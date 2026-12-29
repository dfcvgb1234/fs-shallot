import type { World } from "@dylanebert/shallot";
import { balesOn } from "../bales";
import { contractOn } from "../contracts";
import { contractData } from "../contracts/panels";
import { ownerName, plotAt } from "../countryside/land";
import { sample } from "../countryside/panels";
import { unsampledUnder } from "../countryside/samples";
import { monthText, today } from "../economy/clock";
import { Difficulty, worthHere } from "../economy/difficulty";
import { seedOf } from "../goods";
import { haulProblem } from "../haul";
import { missingToCollect } from "../haul/bales";
import { Intake } from "../planning/intake";
import { weatherLoss } from "../weather/loss";
import { moistureOf, needsWater } from "../weather/moisture";
import { onField } from "../weather/panels";
import { type Crop, CROP_TYPES, CROPS, type Field, fieldById, Fields, isGrain, ownFields, polygonArea, shareLeft, sowable, stageText, statsFor } from ".";
import { attention, careProblem, plansText } from "./automation";
import { baleProblem, baleStatus } from "./baling";
import { FieldWorks } from "./crew";
import { harvestProblem, harvestStatus } from "./harvest";
import { canIrrigate, irrigateProblem, irrigating, irrigationStatus } from "./irrigation";
import { hayYield, mowingProblem, mowingStatus } from "./mowing";
import { cycle, FALLOW_GAIN, nextStep, REPEAT_LOSS, rotationOf, Rotations, type Step, stepEffect } from "./rotation";
import { beingSown, expectedYield, fieldBusy, groundYield, seedNeed, sowProblem, sowStatus } from "./sowing";
import { sprinkled } from "./sprinkling";
import type { FieldStats } from "./stats";
import { balesProblem, stamps, workText } from "./status";
import { partProblem } from "./supplies";
import { ploughUpProblem } from "./sward";
import { missingToTill, suits, TILLAGE_CATEGORIES, tillProblem, tillStatus, usableTools } from "./tillage";
import { canTreat, TREATMENT_KINDS, TREATMENTS, treating, treatmentNeed, treatProblem, treatStatus } from "./treatment";
import { weedCover, weedLoss } from "./weeds";

/** What the player is shown of fields and rotations, as plain data (see ../sim/panels). */

/** The player's fields, for the list. */
export const fields = (world: World) =>
    ownFields(world).map((field) => ({ id: field.id, name: field.name, color: field.color, rotation: rotationOf(world, field)?.name ?? null, size: polygonArea(field.points), stamps: stamps(world, field) }));

/** All rotations, with what they come to and how many fields use each. */
export const rotations = (world: World) =>
    world.resource(Rotations).list.map((rotation) => {
        const { id, name, steps, fertilize, herbicide, irrigate, bale } = rotation;
        return { id, name, fertilize, herbicide, irrigate, bale, steps: steps.map((step, i) => ({ step, effect: stepEffect(steps, i) })), ...cycle(steps), fields: world.resource(Fields).list.filter((f) => f.rotation === id).length };
    });

/** What a step's place in the rotation multiplies its yield by. */
function stepFactor(steps: readonly Step[], i: number): number {
    const effect = stepEffect(steps, i);
    return effect === "rested" ? 1 + FALLOW_GAIN : effect === "repeat" ? 1 - REPEAT_LOSS : 1;
}

/** Liters a square meter, no finer than they are told. */
const told = (perMeter: number) => Math.round(perMeter * 100) / 100;
const percent = (share: number) => Math.round(share * 100) / 100;

/** For each kind of work being done on a field, whether another machine can be sent. */
const help = (world: World, id: number) => world.resource(FieldWorks).flatMap((work) => (work.crew(world, id).length ? [{ machine: work.machine, problem: work.helpProblem(world, id) }] : []));

/** The rotation a field follows and how that goes on, or null. */
function rotationData(world: World, field: Field, known: boolean) {
    const rotation = rotationOf(world, field);
    if (!rotation) return null;
    const { steps } = rotation;
    const next = nextStep(world, field);
    const need = attention(world, field)?.full ?? null;
    return {
        id: rotation.id,
        steps: steps.map((step, i) => ({ step, effect: stepEffect(steps, i), yield: step === "fallow" || !known ? null : told(groundYield(world, field.id, step) * stepFactor(steps, i)) })),
        /** which step comes next, or null */
        next: next === null ? null : field.step % steps.length,
        /** what it needs from the player, or else what its crop has to go without, or null */
        need,
        care: need ? null : careProblem(world, field),
        plans: plansText(world, field),
    };
}

/** The crop on a field: how far it is, and what it will give. */
function growthData(world: World, field: Field, stats: FieldStats, known: boolean) {
    const { crop, growth } = field;
    if (!crop || !growth) return null;
    const now = today(world);
    const left = shareLeft(growth, now) * (1 - weedLoss(growth, now)) * (1 - weatherLoss(growth));
    const { sward } = growth;
    const land = stats.area * stats.farmable;
    const hay = sward ? hayYield(field, now) * land : 0;
    return {
        crop,
        stage: stageText(growth, now),
        ripe: growth.ripe <= now,
        /** its harvest, or null when it stays as it is */
        harvest: Number.isFinite(growth.spoils) ? `${monthText(growth.ripe, now)} to ${monthText(growth.spoils - 0.5, now)}` : null,
        weeds: { cover: weedCover(growth, now) < 0.005 ? 0 : Math.max(0.01, percent(weedCover(growth, now))), lost: percent(weedLoss(growth, now)), sprayed: growth.sprayed !== null },
        sward: sward && {
            from: monthText(growth.ripe, now),
            poorer: growth.ripe <= now && shareLeft(growth, now + 0.1) < shareLeft(growth, now),
            /** until when its rotation keeps it, or null for year after year */
            until: nextStep(world, field) === "grass" ? null : monthText(sward.until - 0.5, now),
        },
        /** what it will give, liters or for grass kilos of hay, and the share that is lost. These change all the time; null where the soil isn't known */
        live: { expected: known ? (sward ? hay : growth.yield * left * land) : null, lost: sward ? 1 - (1 - weedLoss(growth, now)) * (1 - weatherLoss(growth)) : 1 - left, worth: sward ? worthHere(world, "hay", hay) : 0 },
    };
}

/** What can be sown on a bare field; `picked` is what the player chose. */
function sowData(world: World, field: Field, stats: FieldStats, known: boolean, picked: Crop | null) {
    const now = today(world);
    const { id } = field;
    // Else the one that would give the most of those that can be sown now: on this soil once it is known, on good soil until then.
    const worth = (crop: Crop) => (sowable(crop, now) ? 1e6 : 0) + (known ? expectedYield(world, id, crop) : CROP_TYPES[crop].yield) * CROP_TYPES[crop].price;
    const crop = picked ?? CROPS.reduce((best, crop) => (worth(crop) > worth(best) ? crop : best));
    const problem = sowProblem(world, id, crop);
    const seed = seedNeed(world, id);
    const total = Math.round((expectedYield(world, id, crop) * stats.area * stats.farmable) / 100) * 100;
    return {
        crop,
        crops: CROPS.map((crop) => ({ crop, now: sowable(crop, now), suits: stats.suitability[CROP_TYPES[crop].soil] ?? 0, yield: known ? told(expectedYield(world, id, crop)) : null })),
        problem,
        seed,
        part: problem ? null : partProblem(world, field, seedOf(crop), seed),
        total,
        /** euros all of it sells for at usual prices */
        worth: (total / 1000) * CROP_TYPES[crop].price * world.resource(Difficulty).paid,
    };
}

/** What a field can be treated with now, that there is a machine for; `none` when there would be something but no machine. */
function treatData(world: World, field: Field, sandbox: boolean) {
    const { id, growth, fertilized } = field;
    const stands = field.crop !== null && growth !== null && field.bareSince === null;
    const fitting = TREATMENT_KINDS.filter((treatment) => {
        // On bare ground only granules and manure, which goes nowhere else; and nothing that was done already.
        if (treatment === "manure" && (stands || field.soil === "unbroken")) return false;
        if (treatment === "herbicide" ? !stands || growth.sprayed !== null : fertilized !== null || (treatment === "liquid" && !stands)) return false;
        return !stands || sandbox || today(world) < growth.ripe;
    });
    const usable = fitting.filter((treatment) => sandbox || canTreat(world, treatment));
    return {
        none: stands && fitting.length > 0 && !usable.length,
        list: usable.map((treatment) => {
            const problem = treatProblem(world, id, treatment);
            const need = treatmentNeed(world, id, treatment);
            return { treatment, problem, need, part: problem ? null : partProblem(world, field, TREATMENTS[treatment].good, need) };
        }),
    };
}

/** The kinds of soil tool there are for a bare field as it is now, and what is missing to work it at all, or null. */
function tillData(world: World, field: Field, sandbox: boolean) {
    const usable = usableTools(world);
    const rough = field.soil === "stubble" || field.soil === "unbroken";
    return {
        tools: TILLAGE_CATEGORIES.filter((tool) => suits(field, tool) && (usable[tool] || sandbox)).map((tool) => ({ tool, problem: tillProblem(world, field.id, tool) })),
        missing: rough && !sandbox ? missingToTill(world, field) : null,
    };
}

/** What a neighbour's field shows: whose it is, what grows there, and what the player can do there. */
function neighbourData(world: World, field: Field) {
    const { growth, previous } = field;
    // On stubble nothing grows.
    const crop = field.bareSince === null ? field.crop : null;
    const contract = contractOn(world, field.id);
    return {
        name: ownerName(world, field.owner),
        crop,
        stage: crop && growth ? stageText(growth, today(world)) : null,
        previous,
        /** the piece of land it is on, or 0 */
        plot: plotAt(world, ...field.points[0]!)?.id ?? 0,
        contract: contract && contractData(world, contract),
    };
}

/** All that the card of a field shows. `crop` is what the player picked to sow there, if anything. */
export function field(world: World, { id, crop }: { id: number; crop: Crop | null }) {
    const field = fieldById(world, id);
    const stats = field && statsFor(world, id);
    if (!field || !stats) return null;
    const { sandbox } = world.resource(Intake);
    const unsampled = field.owner ? [] : unsampledUnder(world, field.points);
    const known = unsampled.length === 0;
    const bare = fieldBusy(world, id) === null;
    const mowing = mowingStatus(world, id).state;
    const mown = mowing === "none" || mowing === "returning";
    const { straw } = field;
    const byHand = !field.owner && !field.rotation;
    const grass = field.growth?.sward !== undefined && !bare;
    const treatment = treatStatus(world, id).state;
    const harvest = harvestStatus(world, id).state;
    const wet = !field.owner && field.crop !== null && field.bareSince === null && moistureOf(world, field) !== null;
    return {
        id,
        name: field.name,
        color: field.color,
        note: field.note,
        neighbour: field.owner ? neighbourData(world, field) : null,
        stats,
        sandbox,
        /** what the machines on it are doing; this changes all the time */
        work: workText(world, id),
        states: { sow: sowStatus(world, id).state, till: tillStatus(world, id).state, harvest, treat: treatment, water: irrigationStatus(world, id).state, bale: baleStatus(world, id).state, mow: mowing },
        /** whether nothing stands on it and nothing is being done there */
        bare,
        beingSown: beingSown(world, id),
        treating: treating(world, id) !== null,
        /** whether a crop stands on it, rather than its stubble */
        stands: field.crop !== null && field.growth !== null && field.bareSince === null,
        soil: field.soil,
        workedBy: field.workedBy,
        fertilized: field.fertilized,
        help: help(world, id),
        growth: field.owner ? null : growthData(world, field, stats, known),
        /** the rotation it follows, and all there are to choose from */
        rotation: rotationData(world, field, known),
        rotations: world.resource(Rotations).list.map(({ id, name }) => ({ id, name })),
        sow: byHand && bare ? sowData(world, field, stats, known, crop) : null,
        till: byHand && bare ? tillData(world, field, sandbox) : null,
        treat: byHand && treatment !== "waiting" && !treating(world, id) ? treatData(world, field, sandbox) : null,
        /** the straw or hay that lies in rows, once nothing adds to it any more */
        straw: straw && !field.owner && (bare || (grass && mown)) ? { kg: Math.round(straw.kg / 100) * 100, problem: baleProblem(world, id), missing: missingToCollect(world) } : null,
        /** the bales that lie on it, and what keeps them from being brought in */
        bales: balesOn(world, id).length ? { problem: balesProblem(world, field) } : null,
        mow: grass && byHand ? { problem: mowingProblem(world, id), plough: ploughUpProblem(world, id) } : null,
        harvestProblem: byHand && !bare && !grass ? harvestProblem(world, id) : null,
        /** what keeps the grain from being fetched off the field while it is harvested, or null */
        haulProblem: field.crop && isGrain(field.crop) && harvest !== "none" && harvest !== "done" ? haulProblem(world, field.crop) : null,
        /** watering its crop, where that can get dry */
        water: wet ? { dry: needsWater(world, field), sprinkled: sprinkled(world, field), able: canIrrigate(world) || sandbox, busy: irrigating(world, id) !== null, problem: irrigateProblem(world, id) } : null,
        weather: onField(world, field),
        /** the pieces of land under it whose soil isn't known yet */
        unsampled: unsampled.flatMap((plot) => sample(world, { plot: plot.id }) ?? []),
    };
}
