import type { Plugin, World } from "@dylanebert/shallot";
import { type Calendar, Clock, monthText, today } from "../economy/clock";
import { balesOn, clearBales } from "../bales";
import { haulProblem } from "../haul";
import { BaleHaulPlugin, collectProblem, collectStatus, missingToCollect } from "../haul/bales";
import { type Good, goodName, seedOf } from "../goods";
import { distance } from "../hitching";
import { Intake } from "../planning/intake";
import { storesWith } from "../structures";
import type { Treatment } from "../vehicles";
import { needsWater } from "../weather/moisture";
import { weatherNow } from "../weather/state";
import { type Crop, CROP_TYPES, type Field, Fields, isGrain, lookAt, seasonEnd, sowable } from ".";
import { baleStatus, BalingPlugin, balingMonths, cancelBaling, missingToBale, startBaling } from "./baling";
import { crewTimeLeft, FieldWorks } from "./crew";
import { center } from "./geometry";
import { cancelIrrigation, irrigateProblem, irrigating, Irrigating, IrrigationPlugin, missingToIrrigate, startIrrigation } from "./irrigation";
import { sprinkled } from "./sprinkling";
import { freeCombines, HarvestPlugin, harvestProblem, harvestStatus, missingToHarvest, startHarvest } from "./harvest";
import { cancelMowing, missingToMow, mowingProblem, mowingStatus, MowingPlugin, startMowing } from "./mowing";
import { FALLOW_MONTHS, goToStep, nextStep, rotationOf, sowEnd, sowFrom, type Step } from "./rotation";
import { cancelSowing, fieldBusy, missingToSow, Sowing, SowingPlugin, sowProblem, startSowing, widestSowing, workedOn } from "./sowing";
import { refillProblem } from "./refill";
import { type Lack, supplyProblem } from "./supplies";
import { endSward, hasSward } from "./sward";
import { cancelTilling, chooseTool, missingToTill, monthsToSow, startTilling, Tilling, TillagePlugin, usableTools } from "./tillage";
import { cancelTreatment, canTreat, startTreatment, Treating, treatmentNeed, TreatmentPlugin, TREATMENTS, treatProblem, treatStatus, untimely } from "./treatment";
import { weedCover } from "./weeds";

/**
 * Fields that follow a rotation are sown when its next crop's months come, and harvested as soon as they are ripe.
 * Grass is mown each time it is ready, its hay baled, and it is ploughed up after its season if something else comes next.
 * In between their straw is baled, if the rotation says so, and their soil worked, and while they grow they are
 * fertilized and sprayed, with what machines there are.
 */

/** Seconds of game time between looks at the fields. */
const EVERY = 5;
/** Seconds sooner that help must have a machine done with its part of a field to be sent. */
const WORTH_HELPING = 60;

/** Share of the ground weeds have to cover before a rotation has them sprayed: later than one could, so none come up after. */
const WEEDS_WORTH = 0.12;

export const Automation = { create: () => ({ next: 0, /** the round that is under way, on a farm too large for one frame */ round: null as Generator<void> | null }) };

const nameOf = (crop: Crop) => CROP_TYPES[crop].name;

/** The date a bare field is to be sown at next: today, or when it is done waiting. */
const waitsUntil = (field: Field, now: Calendar) => Math.max(now, field.notBefore ?? 0);

/**
 * Have the straw on a bare field baled, if its rotation says so, or the hay on grass, and wait until the bales are off it. When time runs short to
 * work the soil and sow, what isn't done by then is left out, with a note. Returns whether everything else has to wait.
 */
function bringInStraw(world: World, field: Field, step: Step): boolean {
    const { id } = field;
    const lying = balesOn(world, id);
    const baling = baleStatus(world, id).state;
    const sward = hasSward(field) ? field.growth!.sward! : null;
    const wanted = field.straw !== null && (sward !== null || rotationOf(world, field)?.bale === true);
    if (!lying.length && baling === "none" && !wanted) return false;
    const now = today(world);
    // Grass that stays has all the time there is.
    if (step !== "fallow" && !(sward && step === "grass")) field.sowBy ??= sowEnd(step, Math.max(waitsUntil(field, now), sward?.until ?? 0));
    const left = (field.sowBy ?? Infinity) - now - monthsToSow(usableTools(world), field, widestSowing(world) ?? undefined);
    // Machines that are on it already finish.
    if (baling === "waiting") {
        if (left > balingMonths(world, field)) return true;
        cancelBaling(world, id);
    } else if (baling !== "none" && baling !== "returning") return true;
    if (lying.length) {
        if (left > 0 || collectStatus(world, id).state === "collecting") return true;
        clearBales(world, id);
        field.note = "Its bales weren't brought in before it had to be sown, so they were cleared away";
        return false;
    }
    if (!wanted) return false;
    const missing = missingToBale(world) ?? missingToCollect(world);
    // Hay waits for the machines as long as it can.
    if (sward) return left > balingMonths(world, field) && (missing !== null || startBaling(world, id) || workedOn(world, id) !== null);
    if (missing) field.note = `Its straw wasn't baled: ${missing.replace(/^./, (c) => c.toLowerCase())}`;
    else if (left <= balingMonths(world, field)) field.note = "There was no time to bale its straw before it had to be sown";
    else return startBaling(world, id) || fieldBusy(world, id) !== null;
    return false;
}

/** Months that have to be left besides the soil work and sowing to have manure spread. */
const MANURE_MONTHS = 0.5;

/** Liters of manure in store that no other field is to be given. */
function freeManure(world: World, field: Field): number {
    const { jobs, waiting } = world.resource(Treating);
    const others = new Set([...jobs.filter((job) => job.tool.load === "manure").map((job) => job.field), ...waiting.filter((o) => o.treatment === "manure").map((o) => o.field)]);
    others.delete(field.id);
    return storesWith(world, "manure").reduce((sum, store) => sum + store.stockOf("manure"), 0) - [...others].reduce((sum, id) => sum + treatmentNeed(world, id, "manure"), 0);
}

/**
 * Have manure spread on a bare field before its soil is worked, if its rotation has crops fertilized and there is enough of it for all
 * of the field, with what nothing else needs. It costs nothing, so it goes before bought fertilizer. Returns whether everything else has to wait.
 */
function manure(world: World, field: Field, step: Step): boolean {
    const { id } = field;
    const status = treatStatus(world, id);
    const ours = status.state !== "none" && status.state !== "returning" && status.treatment === "manure";
    if (ours && status.state !== "waiting") return true;
    // While the drill or the combine is still leaving it, `sowBy` is not yet about the next crop.
    if (!ours && fieldBusy(world, id) !== null) return false;
    const now = today(world);
    if (step !== "fallow") field.sowBy ??= sowEnd(step, waitsUntil(field, now));
    const left = (field.sowBy ?? Infinity) - now - monthsToSow(usableTools(world), field, widestSowing(world) ?? undefined);
    const due = step !== "fallow" && rotationOf(world, field)!.fertilize && canTreat(world, "manure") && untimely(field, "manure", now) === null && left > MANURE_MONTHS && freeManure(world, field) >= treatmentNeed(world, id, "manure");
    if (ours) {
        if (due) return true;
        cancelTreatment(world, id);
        return false;
    }
    return due && treatProblem(world, id, "manure") === null && startTreatment(world, id, "manure", true);
}

/**
 * Have a bare field's soil worked before its next crop: new ground and stubble as soon as there is any, then a seedbed if there is
 * time for it. An order still waiting is changed when time runs short for its tool. Returns whether sowing has to wait.
 */
function prepare(world: World, field: Field, step: Step): boolean {
    const order = world.resource(Tilling).waiting.find((o) => o.field === field.id);
    if (!order && fieldBusy(world, field.id) !== null) return true;
    const now = today(world);
    if (step !== "fallow") field.sowBy ??= sowEnd(step, waitsUntil(field, now));
    const by = field.sowBy ?? Infinity;
    // Resting ground is left alone until something is to be sown in it.
    const tool = field.soil === "fine" || (field.soil === "worked" && step === "fallow") ? null : chooseTool(usableTools(world), field, by - now, widestSowing(world) ?? undefined);
    if (order && order.category === tool) return true;
    if (order) cancelTilling(world, field.id);
    return tool !== null && startTilling(world, field.id, tool);
}

/** Months from the last mowing until the bales are off the field, at a guess. */
const HAY_MONTHS = 0.8;

/**
 * Look after a field's grass: mow it whenever it is ready, and bring in its hay. When its season is over, or a cut would keep the
 * next crop from being sown in time, it is given up, unless grass comes next again. Returns whether it still stands.
 */
function tendSward(world: World, field: Field, step: Step): boolean {
    if (!hasSward(field)) return false;
    const { state } = mowingStatus(world, field.id);
    if ((state !== "none" && state !== "returning" && state !== "ordered") || bringInStraw(world, field, step)) return true;
    const growth = field.growth!;
    const { until } = growth.sward!;
    const next = Math.max(today(world), growth.ripe);
    const by = step === "grass" || step === "fallow" ? Infinity : sowEnd(step, until);
    if (next < until && next + HAY_MONTHS + monthsToSow(usableTools(world), field, widestSowing(world) ?? undefined) <= by) {
        if (mowingProblem(world, field.id) === null) startMowing(world, field.id);
        return true;
    }
    if (step === "grass") {
        // The same grass stays for another season.
        growth.sward!.until = seasonEnd(next);
        goToStep(world, field, field.step + 1);
        return true;
    }
    cancelMowing(world, field.id);
    if (workedOn(world, field.id)) return true;
    endSward(world, field);
    return false;
}

/** Take a field's rotation on: past a rest that is over or a season that was missed, or have it sown. */
function advance(world: World, field: Field): void {
    const now = today(world);
    const step = nextStep(world, field);
    const order = world.resource(Sowing).waiting.find((o) => o.field === field.id);
    if (order) {
        // The rotation was changed after it was ordered.
        if (step !== null && order.crop !== step) cancelSowing(world, field.id);
        else return;
    }
    if (step === null || tendSward(world, field, step) || bringInStraw(world, field, step) || manure(world, field, step) || prepare(world, field, step)) return;
    if (step === "fallow") {
        if (now - (field.bareSince ?? now) >= FALLOW_MONTHS) goToStep(world, field, field.step + 1);
        return;
    }
    if (now >= field.sowBy!) {
        field.note ||= `${nameOf(step)} wasn't sown in time, so it was left out this time`;
        goToStep(world, field, field.step + 1);
        return;
    }
    // Its season counts in the sandbox too, or a field would be sown and cut without end.
    if (waitsUntil(field, now) > now || !sowable(step, now)) return;
    if (sowProblem(world, field.id, step) === null) startSowing(world, field.id, step);
}

/** What a growing crop is to be given now, or null. Liquid fertilizer gives more, so granules are for farms without a sprayer, or without any of it in store. */
function wantedCare(world: World, field: Field): Treatment | null {
    const { fertilize, herbicide } = rotationOf(world, field)!;
    const { growth } = field;
    if (!growth || field.bareSince !== null) return null;
    const now = today(world);
    const kinds = (["liquid", "solid"] as const).filter((treatment) => canTreat(world, treatment));
    const kind = kinds.find((treatment) => !supplyProblem(world, field, TREATMENTS[treatment].good)) ?? kinds[0] ?? "solid";
    // Its season counts in the sandbox too, or a ripe crop would wait for it.
    const due = (treatment: Treatment) => canTreat(world, treatment) && untimely(field, treatment, now) === null;
    if (herbicide && weedCover(growth, now) >= WEEDS_WORTH && due("herbicide")) return "herbicide";
    return fertilize && due(kind) && lookAt(growth, now).height >= 0.02 ? kind : null;
}

/** Have a growing crop fertilized and sprayed when it is time, with what nothing else needs. */
function care(world: World, field: Field): void {
    const order = world.resource(Treating).waiting.find((o) => o.field === field.id);
    // That is seen to before sowing (see `manure`).
    if (order?.treatment === "manure") return;
    const wanted = wantedCare(world, field);
    if (order) {
        if (order.treatment !== wanted && order.spare) cancelTreatment(world, field.id);
        return;
    }
    if (irrigating(world, field.id) !== null) return;
    if (wanted !== null && treatProblem(world, field.id, wanted) === null) startTreatment(world, field.id, wanted, true);
}

/** What there is none of in store to look after a field's crop with now, as its rotation asks, for the player; or null. */
export function careProblem(world: World, field: Field): string | null {
    const wanted = rotationOf(world, field) && treatStatus(world, field.id).state === "none" ? wantedCare(world, field) : null;
    return wanted && (supplyProblem(world, field, TREATMENTS[wanted].good)?.full ?? null);
}

/** Whether a field's rotation has its crop watered, and it is too dry now, with no sprinklers to see to it. */
const thirsty = (world: World, field: Field): boolean => rotationOf(world, field)!.irrigate && needsWater(world, field) && !sprinkled(world, field);

/** Have a growing crop watered when it is dry, unless rain does it, with what nothing else needs. */
function irrigate(world: World, field: Field): void {
    const due = thirsty(world, field) && weatherNow(world).rain === 0;
    const order = world.resource(Irrigating).waiting.find((o) => o.field === field.id);
    if (order) {
        if (!due && order.spare) cancelIrrigation(world, field.id);
    } else if (due && irrigateProblem(world, field.id) === null) startIrrigation(world, field.id, true);
}

/** Send the free combines out: to what spoils first, and of that to what is nearest to one. */
function harvestRipe(world: World): void {
    const now = today(world);
    let combines = freeCombines(world);
    if (!combines.length) return;
    let ripe = world
        .resource(Fields)
        .list.filter((f) => f.rotation && f.growth && f.growth.ripe <= now && harvestProblem(world, f.id) === null)
        .map((field) => ({ field, middle: center(field.points), spoils: field.growth!.spoils }));
    while (ripe.length && combines.length) {
        const far = ({ middle }: (typeof ripe)[number]) => Math.min(...combines.map((c) => distance(c.position, middle)));
        const soonest = Math.min(...ripe.map((r) => r.spoils));
        const best = ripe.filter((r) => r.spoils === soonest).reduce((a, b) => (far(b) < far(a) ? b : a));
        startHarvest(world, best.field.id);
        ripe = ripe.filter((r) => r !== best);
        combines = freeCombines(world);
    }
}

/** Send machines that no field waits for to help on fields that are being worked, where most is left to do first. */
function helpOut(world: World): void {
    const fields = world.resource(Fields).list.filter((f) => f.rotation);
    for (const work of world.resource(FieldWorks)) {
        while (work.spare(world)) {
            const busy = fields
                .map(({ id }) => ({ id, left: crewTimeLeft(work.crew(world, id)) }))
                .filter(({ left }) => left > WORTH_HELPING)
                .sort((a, b) => b.left - a.left);
            if (!busy.some(({ id }) => work.sendHelp(world, id, WORTH_HELPING))) break;
        }
    }
}

/** Fields that are looked after in one frame. The rest of a larger farm's follow in the next ones, or the game would stutter. */
const AT_ONCE = 40;

/** Look after every field that follows a rotation, with a pause after every so many. */
function* round(world: World): Generator<void> {
    const state = world.resource(Fields);
    let done = 0;
    for (const field of [...state.list]) {
        if (!field.rotation || !state.list.includes(field)) continue;
        if (done++ && done % AT_ONCE === 1) yield;
        advance(world, field);
    }
    if (done > AT_ONCE) yield;
    harvestRipe(world);
    if (done > AT_ONCE) yield;
    done = 0;
    for (const field of [...state.list]) {
        if (!field.rotation || !rotationOf(world, field) || !state.list.includes(field)) continue;
        if (done++ && done % AT_ONCE === 1) yield;
        care(world, field);
        irrigate(world, field);
    }
    if (done > AT_ONCE) yield;
    helpOut(world);
}

/** Look after every field that follows a rotation. */
export function runRotations(world: World): void {
    for (const _ of round(world));
}

/** Have a field go on with another step, taking back an order for what was next. */
export function chooseStep(world: World, field: Field, step: number): void {
    cancelSowing(world, field.id);
    goToStep(world, field, step);
}

/** Leave out the crop that is next this time. */
export function skipStep(world: World, field: Field): void {
    const skipped = nextStep(world, field);
    chooseStep(world, field, field.step + 1);
    // When the same comes next it is for the season after.
    if (skipped && skipped !== "fallow" && nextStep(world, field) === skipped) field.notBefore = sowEnd(skipped, today(world));
}

/** When the next step's crop is sown at the earliest, given what stands on the field. Null for a rest, and for grass that stays. */
export function nextSowing(world: World, field: Field): Calendar | null {
    const step = nextStep(world, field);
    if (step === null || step === "fallow" || (step === "grass" && hasSward(field))) return null;
    const standing = hasSward(field) ? field.growth!.sward!.until : field.growth?.ripe;
    const free = fieldBusy(world, field.id) !== null && standing ? standing : 0;
    return sowFrom(step, Math.max(waitsUntil(field, today(world)), free));
}

/** What the work ordered on a field has run out of while there is no more, or null. */
export function runDry(world: World, field: Field): Lack | null {
    const sowing = world.resource(Sowing).waiting.find((o) => o.field === field.id);
    if (sowing) return supplyProblem(world, field, seedOf(sowing.crop));
    const treating = world.resource(Treating).waiting.find((o) => o.field === field.id && !o.spare);
    if (treating) return supplyProblem(world, field, TREATMENTS[treating.treatment].good);
    const full = refillProblem(world, field.id);
    if (full === null) return null;
    if (irrigating(world, field.id) !== null) return { short: "No water", full };
    const care = treatStatus(world, field.id);
    const good: Good | null = care.state !== "none" && care.state !== "returning" ? TREATMENTS[care.treatment].good : field.crop && seedOf(field.crop);
    return { short: (good && supplyProblem(world, field, good)?.short) || (good ? `No ${goodName(good)}` : "Can't fill up"), full };
}

/** What a field needs from the player to go on: in two or three words, and in full. Null when it runs by itself. */
export function attention(world: World, field: Field): Lack | null {
    if (!rotationOf(world, field)) return null;
    const dry = runDry(world, field);
    if (dry) return dry;
    const now = today(world);
    const step = nextStep(world, field);
    if (step === null) return { short: "Empty rotation", full: "Its rotation has no crops in it" };
    const harvest = harvestStatus(world, field.id).state;
    const cutting = harvest !== "none" && harvest !== "done" && harvest !== "returning";
    if (field.crop && isGrain(field.crop) && (cutting || (harvest === "none" && field.growth!.ripe <= now))) {
        const problem = cutting ? null : harvestProblem(world, field.id);
        const missing = missingToHarvest(world);
        if (problem && missing) return { short: `No ${missing}`, full: problem };
        const haul = haulProblem(world, field.crop);
        return haul === null ? null : { short: `Can't store ${CROP_TYPES[field.crop].grain}`, full: haul };
    }
    if (hasSward(field)) {
        const missing = missingToMow(world);
        if (missing && field.growth!.ripe <= now) return { short: `No ${missing}`, full: mowingProblem(world, field.id) ?? "" };
        const idle = field.straw && workedOn(world, field.id) === null ? missingToBale(world) : null;
        if (idle) return { short: idle === "Buy a baler in the shop" ? "No baler" : "Tractor too weak", full: idle };
    }
    const [bale] = balesOn(world, field.id);
    if (bale) {
        const problem = collectProblem(world, bale.kind, bale.good);
        return problem === null ? null : { short: "Can't store bales", full: problem };
    }
    if ((field.soil === "stubble" || field.soil === "unbroken") && fieldBusy(world, field.id) === null && !world.resource(Intake).sandbox) {
        // With a tool it is only a moment until it is ordered.
        const problem = missingToTill(world, field);
        return problem === null ? null : { short: field.soil === "unbroken" ? "Can't plough" : "No soil tool", full: problem };
    }
    if (thirsty(world, field) && irrigating(world, field.id) === null) {
        const missing = missingToIrrigate(world);
        if (missing) return missing;
    }
    if (step === "fallow" || fieldBusy(world, field.id) !== null || waitsUntil(field, now) > now || !sowable(step, now)) return null;
    const problem = sowProblem(world, field.id, step);
    if (problem === null) return null;
    const missing = missingToSow(world);
    return { short: missing ? `No ${missing}` : (supplyProblem(world, field, seedOf(step))?.short ?? "Can't sow"), full: problem };
}

/** What a bare field that follows a rotation waits for: "Oats in March". */
export function plansText(world: World, field: Field): string {
    const now = today(world);
    const step = nextStep(world, field);
    if (step === null) return "";
    if (step === "fallow") return `Resting until ${monthText((field.bareSince ?? now) + FALLOW_MONTHS, now)}`;
    const at = nextSowing(world, field)!;
    return at <= now ? `${nameOf(step)} now` : `${nameOf(step)} in ${monthText(at, now)}`;
}

export const RotationPlugin: Plugin = {
    name: "Rotation",
    dependencies: [HarvestPlugin, SowingPlugin, TillagePlugin, TreatmentPlugin, IrrigationPlugin, MowingPlugin, BalingPlugin, BaleHaulPlugin],
    systems: [
        {
            name: "Rotation/Run",
            update(world) {
                const state = world.resource(Automation);
                const { elapsed } = world.resource(Clock);
                if (!state.round) {
                    if (elapsed < state.next) return;
                    state.next = elapsed;
                    state.round = round(world);
                }
                if (!state.round.next().done) return;
                state.round = null;
                // Counted from when it began. Until now it was due: a farm that is saved meanwhile begins it again.
                state.next += EVERY;
            },
        },
    ],
};
