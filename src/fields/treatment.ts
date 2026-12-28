import type { Plugin, World } from "@dylanebert/shallot";
import { notAllowed } from "../contracts/state";
import { type Calendar, today } from "../economy/clock";
import { type Good, SPREAD_RATE } from "../goods";
import { isIdle } from "../hitching";
import { Intake } from "../planning/intake";
import { StructuresPlugin } from "../structures";
import { Terrain } from "../terrain";
import { type CareCategory, type CareTool, isCareTool, SelfPropelledSprayer, Tractor, Trailer, type Treatment, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { freeDrivers } from "../workers";
import { CROP_TYPES, dormant, type Field, Fields, FieldsPlugin, lookAt, polygonArea } from ".";
import { Baling } from "./baling";
import { crewStatus, wholeField } from "./crew";
import { Harvest, harvestStatus } from "./harvest";
import { irrigating } from "./irrigation";
import { Mowing } from "./mowing";
import { beingSown, fieldBusy, Sowing, sowingWaits, workedOn } from "./sowing";
import { type Lack, storeSupply, suppliedByFarm, supplyNeed, supplyProblem } from "./supplies";
import { Tilling } from "./tillage";
import { pickTractor, sendTractor, shelveJobs, stepJobs, type TractorJob, type TractorWork } from "./tractor-work";
import { syncTreatments } from "./treatment-view";
import { weedCover } from "./weeds";

/**
 * Looking after a crop: fertilizing it once, with granules, liquid or manure before it is sown, and spraying it against weeds. A spreader or a
 * sprayer drives over the field for it, filled at the farm's stores. It works once all of the field has had it.
 */

interface TreatmentType {
    /** as the player knows it */
    name: string;
    /** what puts it out */
    care: CareCategory;
    /** in a lane, and what a machine says it is doing */
    verb: string;
    doing: string;
    /** share it adds to the yield of the crop */
    gain: number;
    /** what it takes, and how many liters of that go on a square meter */
    good: Good;
    rate: number;
}

export const TREATMENTS: Record<Treatment, TreatmentType> = {
    solid: { name: "Solid fertilizer", care: "spreader", verb: "Spread", doing: "Spreading fertilizer on", gain: 0.15, good: "solid-fertilizer", rate: SPREAD_RATE.solid },
    liquid: { name: "Liquid fertilizer", care: "sprayer", verb: "Spray", doing: "Spraying fertilizer on", gain: 0.2, good: "liquid-fertilizer", rate: SPREAD_RATE.liquid },
    herbicide: { name: "Herbicide", care: "sprayer", verb: "Spray", doing: "Spraying weeds on", gain: 0, good: "herbicide", rate: SPREAD_RATE.herbicide },
    manure: { name: "Manure", care: "manure-spreader", verb: "Spread", doing: "Spreading manure on", gain: 0.2, good: "manure", rate: SPREAD_RATE.manure },
};
export const TREATMENT_KINDS = Object.keys(TREATMENTS) as Treatment[];

/** What the machines for it are called in the middle of a sentence. */
const TOOLS: Record<CareCategory, string> = { spreader: "fertilizer spreader", sprayer: "field sprayer", "manure-spreader": "manure spreader" };
/** Share of the ground weeds have to cover before there is anything to spray. */
export const WEEDS_UP = 0.03;
/** Share of its height up to which a crop can have granules spread on it. */
const HALF_GROWN = 0.5;

type TreatJob = TractorJob<CareTool>;

/** A field to be treated once a machine for it is free. */
interface TreatOrder {
    field: number;
    treatment: Treatment;
    /** ordered by a rotation, to be done with machines and workers that nothing else needs */
    spare: boolean;
}

export const Treating = { create: () => ({ jobs: [] as TreatJob[], waiting: [] as TreatOrder[], terrainVersion: -1 }) };

const fieldOf = (world: World, id: number) => world.resource(Fields).list.find((f) => f.id === id);

export type TreatStatus =
    | { state: "none" }
    | { state: "waiting" | "fetching" | "travelling" | "working" | "returning"; progress: number; treatment: Treatment };

/** What the machine sent to treat a field is doing, or whether the field waits for one. */
export function treatStatus(world: World, id: number): TreatStatus {
    const { jobs, waiting } = world.resource(Treating);
    const field = fieldOf(world, id);
    const job = jobs.find((j) => j.field === id && j.sown === field?.sown && !j.cleared);
    if (job) return { ...(crewStatus([job]) as { state: "working"; progress: number }), treatment: job.tool.load! };
    const order = waiting.find((o) => o.field === id);
    if (order) return { state: "waiting", progress: 0, treatment: order.treatment };
    const back = jobs.find((j) => j.field === id && j.sown === field?.sown);
    return back ? { state: "returning", progress: 1, treatment: back.tool.load! } : { state: "none" };
}

/** What keeps others off a field while a machine is on its way to treat it or at it, or null. One that only waits for a machine keeps nobody. */
export function treating(world: World, id: number): string | null {
    const status = treatStatus(world, id);
    if (status.state === "none" || status.state === "waiting" || status.state === "returning") return null;
    return status.treatment === "herbicide" ? "It is being sprayed" : "It is being fertilized";
}

/** What fertilizer on a bare field multiplies the next crop's yield by. */
export const fertilizerFactor = ({ fertilized, bareSince }: Pick<Field, "fertilized" | "bareSince">): number =>
    1 + (fertilized && bareSince !== null ? TREATMENTS[fertilized].gain : 0);

/** Whether a crop stands on a field, rather than what is left of one. */
const standing = ({ crop, growth, bareSince }: Field) => crop !== null && growth !== null && bareSince === null;

/** Why a field is not at the point for a treatment at a date, or null. The sandbox goes by what stands there alone. */
export function untimely(field: Field, treatment: Treatment, now: Calendar, sandbox = false): string | null {
    const { growth, soil } = field;
    if (treatment !== "herbicide" && field.fertilized) return "This crop has been fertilized";
    if (!standing(field)) {
        if (treatment === "herbicide") return "There is no crop to protect";
        if (treatment === "liquid") return "Liquid fertilizer goes on a growing crop";
        if (soil === "unbroken") return "Plough the new ground first";
        // The next soil work turns it under.
        if (treatment === "manure") return null;
        return soil === "stubble" ? "Work the stubble into the soil first" : null;
    }
    if (treatment === "manure") return "Manure goes on bare ground, before sowing";
    if (treatment === "herbicide" && growth!.sprayed !== null) return "Its weeds have been sprayed";
    const { height, ripeness } = lookAt(growth!, now);
    if (!sandbox) {
        if (ripeness > 0) return "The crop is too far on";
        if (growth!.sward && now >= growth!.ripe) return "Mow it first";
        if (treatment !== "herbicide" && dormant(growth!, now) && height >= 0.02) return "The grass doesn't grow now";
        if (treatment === "solid" && height > HALF_GROWN) return "The crop is too tall for the spreader";
        if (treatment !== "solid" && height < 0.02) return "Wait until the crop has sprouted";
    }
    return treatment === "herbicide" && weedCover(growth!, now) < WEEDS_UP ? "No weeds have come up yet" : null;
}

/** Liters to have in store for a treatment of a field: none where the farm's stores aren't used. */
export function treatmentNeed(world: World, id: number, treatment: Treatment): number {
    const field = fieldOf(world, id);
    return field ? supplyNeed(world, field, TREATMENTS[treatment].rate) : 0;
}

/** Whether there is a machine for a treatment and what it takes to drive it, busy or not. */
export function canTreat(world: World, treatment: Treatment): boolean {
    const { list } = world.resource(Vehicles);
    const { care } = TREATMENTS[treatment];
    return list.some((v) => isCareTool(v) && v.care === care && (v instanceof SelfPropelledSprayer || list.some((t) => t instanceof Tractor && t.canTow(v))));
}

/** Which machine is missing for a treatment, or null. Ones out working only make a field wait. */
function machineProblem(world: World, treatment: Treatment): string | null {
    if (canTreat(world, treatment)) return null;
    const { care } = TREATMENTS[treatment];
    const { list } = world.resource(Vehicles);
    if (!list.some((v) => isCareTool(v) && v.care === care)) return `Buy a ${TOOLS[care]} in the shop`;
    return list.some((v) => v instanceof Tractor) ? `Buy a tractor strong enough to pull the ${TOOLS[care]}` : `Buy a tractor to pull the ${TOOLS[care]}`;
}

/** What other work on a field a treatment has to wait for, or null. */
function occupied(world: World, field: Field): string | null {
    if (!standing(field)) return fieldBusy(world, field.id);
    if (beingSown(world, field.id)) return "Still being sown";
    if (field.growth!.sward) return (field.straw && "Bale its hay first") || workedOn(world, field.id);
    if (harvestStatus(world, field.id).state !== "none") return "It is being harvested";
    return irrigating(world, field.id);
}

/** Why a field can't be given a treatment now, or null. */
export function treatProblem(world: World, id: number, treatment: Treatment): string | null {
    const field = fieldOf(world, id);
    if (!field) return "No such field";
    const barred = notAllowed(world, field, treatment === "herbicide" ? "spray" : treatment === "manure" ? "manure" : "fertilize");
    if (barred) return barred;
    if (treatStatus(world, id).state === "waiting") return "It waits for a machine already";
    const busy = treating(world, id) ?? occupied(world, field);
    if (busy) return busy;
    const { sandbox } = world.resource(Intake);
    const timing = untimely(field, treatment, today(world), sandbox);
    // The sandbox can do without machines (see startTreatment) and supplies.
    if (timing || sandbox) return timing;
    return machineProblem(world, treatment) ?? supplyProblem(world, field, TREATMENTS[treatment].good)?.full ?? null;
}

/** Leave a field as a treatment that has been all over it does. */
function treated(world: World, field: Field, treatment: Treatment): void {
    if (treatment === "herbicide") {
        if (field.growth) field.growth.sprayed = today(world);
    } else {
        field.fertilized = treatment;
        // Before sowing it is reckoned in with the soil (see expectedYield).
        if (standing(field)) field.growth!.yield *= 1 + TREATMENTS[treatment].gain;
    }
    world.resource(Fields).version++;
}

/**
 * Have a field treated, as soon as a machine for it is free: with `spare` one that no other work needs. Some of what
 * it takes has to be in store; the machine waits for more where that isn't enough. In the sandbox, without the machines for it, it simply is.
 */
export function startTreatment(world: World, id: number, treatment: Treatment, spare = false): boolean {
    const field = fieldOf(world, id);
    if (!field || treatProblem(world, id, treatment)) return false;
    if (machineProblem(world, treatment)) {
        treated(world, field, treatment);
        return true;
    }
    world.resource(Treating).waiting.push({ field: id, treatment, spare });
    dispatch(world);
    world.resource(Fields).version++;
    return true;
}

/** Take back the order to treat a field that still waits for a machine. */
export function cancelTreatment(world: World, id: number): void {
    const state = world.resource(Treating);
    if (!state.waiting.some((o) => o.field === id)) return;
    state.waiting = state.waiting.filter((o) => o.field !== id);
    world.resource(Fields).version++;
}

/** Whether a field the player had treated waits for a machine: one that waits for what goes on it keeps no machine from other work. */
export const treatingWaits = (world: World): boolean =>
    world.resource(Treating).waiting.some(({ field: id, treatment, spare }) => {
        const field = fieldOf(world, id);
        return !spare && field !== undefined && !supplyProblem(world, field, TREATMENTS[treatment].good);
    });

/** Whether a field waits for a machine for sowing, soil work, mowing or baling: until it has one, no machine is spare. */
const othersWait = (world: World): boolean => world.resource(Tilling).waiting.length > 0 || world.resource(Mowing).waiting.length > 0 || world.resource(Baling).waiting.length > 0 || sowingWaits(world);

/** Whether a machine can go without keeping it, its tractor or its driver from a harvest or hauling, when no other field waits for one. */
function isSpare(world: World, vehicle: Vehicle): boolean {
    const now = today(world);
    const ripe = world.resource(Fields).list.some((f) => !f.owner && standing(f) && !f.growth!.sward && f.growth!.ripe <= now);
    if (!ripe && !world.resource(Harvest).jobs.some((job) => !job.done)) return true;
    // One worker stays to haul the grain and, if a trailer is to do it, a tractor.
    if (isIdle(vehicle) && freeDrivers(world) <= 1) return false;
    if (!(vehicle instanceof Tractor)) return true;
    const { list } = world.resource(Vehicles);
    return !list.some((v) => v instanceof Trailer) || list.filter((v) => v instanceof Tractor && isIdle(v)).length > 1;
}

/** Send machines to the fields that wait, first come first served for each kind of them. */
function dispatch(world: World): void {
    const state = world.resource(Treating);
    const { sandbox } = world.resource(Intake);
    const taken = new Set<CareCategory>();
    // Many fields can wait for months, so what is the same for all of them is only looked up once.
    const lacks = new Map<Good, Lack | null>();
    const lackOf = (field: Field, good: Good): Lack | null => {
        if (!suppliedByFarm(world, field)) return null;
        if (!lacks.has(good)) lacks.set(good, supplyProblem(world, field, good));
        return lacks.get(good)!;
    };
    let keep: boolean | null = null;
    for (const order of [...state.waiting]) {
        const { care, good } = TREATMENTS[order.treatment];
        const field = fieldOf(world, order.field);
        const late = field ? untimely(field, order.treatment, today(world), sandbox) : null;
        const lack = field && lackOf(field, good);
        // One that a rotation ordered is ordered again once there is some.
        if (!field || late || (lack && order.spare)) {
            cancelTreatment(world, order.field);
            if (field && !order.spare) field.note = "No machine or worker was free to treat it in time";
            continue;
        }
        if (lack || taken.has(care) || (order.spare && (keep ??= othersWait(world))) || occupied(world, field)) continue;
        const machine = pickTractor(world, field, state.jobs, (v): v is CareTool => isCareTool(v) && v.care === care);
        if (!machine) {
            taken.add(care);
            continue;
        }
        if (order.spare && !isSpare(world, machine.vehicle)) continue;
        state.waiting = state.waiting.filter((o) => o !== order);
        const { tool } = machine;
        tool.load = order.treatment;
        tool.cropHeight = standing(field) ? CROP_TYPES[field.crop!].height * lookAt(field.growth!, today(world)).height : 0;
        state.jobs = sendTractor(world, WORK, state.jobs, field, machine, wholeField(world, field, machine));
        world.resource(Fields).version++;
    }
}

const WORK: TractorWork<CareTool> = {
    verb: ({ load }) => TREATMENTS[load!].verb,
    task: ({ load }, field) => `${TREATMENTS[load!].doing} ${field.name}`,
    supply: storeSupply({
        hold: (tool) => tool.hold,
        good: (_, { tool }) => TREATMENTS[tool.load!].good,
        rate: (good) => TREATMENT_KINDS.map((kind) => TREATMENTS[kind]).find((t) => t.good === good)!.rate,
    }),
    finish: (world, { tool }, field) => treated(world, field, tool.load!),
};

/** Move the treatments along: called after each stretch of driving. */
export function treatStep(world: World, seconds = 0): void {
    const state = world.resource(Treating);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept.
        state.terrainVersion = terrain.version;
        shelveJobs(world, state.jobs);
        for (const { field } of [...state.waiting]) cancelTreatment(world, field);
        state.jobs = [];
    }
    if (state.waiting.length) dispatch(world);
    state.jobs = stepJobs(world, WORK, state.jobs, seconds);
}

export const TreatmentPlugin: Plugin = {
    name: "Treatment",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(treatStep);
        syncTreatments(world, []);
    },
    systems: [{ name: "Treatment/Draw", update: (world) => syncTreatments(world, world.resource(Treating).jobs) }],
};
