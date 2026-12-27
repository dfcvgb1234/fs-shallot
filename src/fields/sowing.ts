import type { Plugin, World } from "@dylanebert/shallot";
import { today } from "../economy/clock";
import { canAfford, earn, formatMoney, spend } from "../economy/money";
import { findRig, nearest } from "../hitching";
import { Intake } from "../planning/intake";
import { StructuresPlugin } from "../structures";
import { CROP, FIELD_ID, Terrain } from "../terrain";
import { Drill, Tractor, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Crop, CROP_TYPES, type Field, Fields, FieldsPlugin, plant, polygonArea, soilYield, sowable, sowing, sowMonths, standingRipe, statsFor } from ".";
import { cropGrows } from "./cover";
import { center } from "./geometry";
import { harvestStatus } from "./harvest";
import { yieldFactor } from "./rotation";
import { soilFactor, tillStatus } from "./tillage";
import { canGoOn, type FieldJob, type FieldWork, goOn, jobStatus, shelveJobs, startJob, stepJobs } from "./tractor-work";

/** A tractor sowing one field with the seed drill it fetched. */
type SowJob = FieldJob<Drill>;

const WORK: FieldWork<SowJob> = {
    verb: () => "Sow",
    task: (_, field) => `Sowing ${field.name}`,
    width: ({ implement }) => implement.sowingWidth,
    mark(world) {
        const map = world.resource(Terrain).map!;
        return (value, x, z) => {
            const bare = value & FIELD_ID;
            return cropGrows(map, x, z) ? bare | CROP : bare;
        };
    },
};

/** A field to be sown once a tractor and a drill are free. The seed is paid. */
interface SowOrder {
    field: number;
    /** Field.sown when it was ordered */
    sown: number;
    crop: Crop;
    cost: number;
}

export const Sowing = { create: () => ({ jobs: [] as SowJob[], waiting: [] as SowOrder[], terrainVersion: -1 }) };

export type SowStatus = { state: "none" } | { state: "waiting" | "fetching" | "travelling" | "sowing" | "returning"; progress: number };

/** What the tractor sent to sow a field is doing, or whether it waits for one. */
export function sowStatus(world: World, id: number): SowStatus {
    const { jobs, waiting } = world.resource(Sowing);
    if (waiting.some((order) => order.field === id)) return { state: "waiting", progress: 0 };
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const job = jobs.find((j) => j.field === id && j.sown === field?.sown);
    if (!job) return { state: "none" };
    const { state, progress } = jobStatus(job);
    return { state: state === "working" ? "sowing" : state, progress };
}

/** Whether some of a field has still to be sown. */
export function beingSown(world: World, id: number): boolean {
    const { state } = sowStatus(world, id);
    return state !== "none" && state !== "returning";
}

/** Euros of seed for a field. */
export function seedCost(world: World, id: number, crop: Crop): number {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || world.resource(Intake).sandbox) return 0;
    return Math.round(polygonArea(field.points) * CROP_TYPES[crop].seed);
}

/** Liters a square meter of a field gives of a crop sown after what stands or stood on it, on the soil as it is. */
export function expectedYield(world: World, id: number, crop: Crop): number {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const past = field ? yieldFactor(field.bareSince === null ? field.crop : field.previous, field.bareSince, crop, today(world)) : 1;
    return past * (field ? soilFactor(field) : 1) * groundYield(world, id, crop);
}

/** Liters a square meter of a field's soil gives of a crop, whatever grew on it before. */
export function groundYield(world: World, id: number, crop: Crop): number {
    const stats = statsFor(world, id);
    const { yield: best, soil } = CROP_TYPES[crop];
    return best * soilYield(stats?.suitability[soil] ?? 0, stats?.soil?.fertility ?? 0);
}

/** What keeps a field from being sown with anything now, or null. */
export function fieldBusy(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field) return "No such field";
    if (world.resource(Sowing).waiting.some((order) => order.field === id)) return "Waiting to be sown";
    if (beingSown(world, id)) return "Already being sown";
    const work = tillStatus(world, id).state;
    if (work === "waiting") return "Its soil waits to be worked";
    if (work !== "none" && work !== "returning") return "Its soil is being worked";
    if (!field.crop) return null;
    const { state } = harvestStatus(world, id);
    return state === "done" || state === "returning" ? null : `Already growing ${CROP_TYPES[field.crop].grain}`;
}

/** Why a field can't be sown with a crop now, or null. */
export function sowProblem(world: World, id: number, crop: Crop): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const busy = fieldBusy(world, id);
    if (!field || busy) return busy;
    // The sandbox can do without machines (see startSowing), worked soil, money and the calendar.
    if (world.resource(Intake).sandbox) return null;
    if (field.soil === "stubble") return "Work the stubble into the soil first";
    if (!sowable(crop, today(world))) return `Sow in ${sowMonths(crop)}`;
    const machines = machineProblem(world);
    if (machines) return machines;
    const cost = seedCost(world, id, crop);
    return canAfford(world, cost) ? null : `You can't afford the seed: it costs ${formatMoney(cost)}`;
}

const isDrill = (vehicle: Vehicle): vehicle is Drill => vehicle instanceof Drill;

/** Which machine is missing to sow at all, or null. Ones out working only make a field wait. */
function machineProblem(world: World): string | null {
    const missing = missingToSow(world);
    return missing && (missing === "seed drill" ? "Buy a seed drill in the shop" : "Buy a tractor to pull the seed drill");
}

/** The kind of machine there is none of to sow with, or null. */
export function missingToSow(world: World): "seed drill" | "tractor" | null {
    const { list } = world.resource(Vehicles);
    const drills = list.filter(isDrill);
    if (!drills.length) return "seed drill";
    return list.some((v) => v instanceof Tractor && drills.some((drill) => v.canTow(drill))) ? null : "tractor";
}

/**
 * Pay for the seed and have a field sown, as soon as a tractor and a seed drill are free. In the sandbox, without
 * the machines for it, the crop is simply there.
 */
export function startSowing(world: World, id: number, crop: Crop): boolean {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const cost = seedCost(world, id, crop);
    if (!field || sowProblem(world, id, crop) || !spend(world, cost)) return false;
    if (machineProblem(world)) {
        plant(world, id, crop, { ...standingRipe(crop, today(world)), yield: expectedYield(world, id, crop) });
        return true;
    }
    world.resource(Sowing).waiting.push({ field: id, sown: field.sown, crop, cost });
    dispatch(world);
    world.resource(Fields).version++;
    return true;
}

/** Take back the order to sow a field that still waits for a tractor, and get the seed's price back. */
export function cancelSowing(world: World, id: number): void {
    const state = world.resource(Sowing);
    const order = state.waiting.find((o) => o.field === id);
    if (!order) return;
    state.waiting = state.waiting.filter((o) => o !== order);
    earn(world, order.cost);
    world.resource(Fields).version++;
}

/** Send tractors to the fields that wait, first come first served. */
function dispatch(world: World): void {
    const state = world.resource(Sowing);
    for (const order of [...state.waiting]) {
        const field = world.resource(Fields).list.find((f) => f.id === order.field);
        const late = !world.resource(Intake).sandbox && !sowable(order.crop, today(world));
        if (!field || field.sown !== order.sown || late) {
            cancelSowing(world, order.field);
            if (field && late) field.note = `No tractor was free to sow ${CROP_TYPES[order.crop].name.toLowerCase()} in time. The seed was paid back`;
            continue;
        }
        const middle = center(field.points);
        // One that is bringing a drill back anyway goes straight on.
        const passing = state.jobs.filter(canGoOn);
        const tractor = nearest(passing.map((job) => job.tractor), middle);
        const last = passing.find((job) => job.tractor === tractor);
        const rig = last ? null : findRig(world, middle, isDrill);
        if (!last && !rig) return;
        state.waiting = state.waiting.filter((o) => o !== order);
        const now = today(world);
        const liters = expectedYield(world, field.id, order.crop);
        const { sandbox } = world.resource(Intake);
        plant(world, field.id, order.crop, sandbox ? { ...standingRipe(order.crop, now), yield: liters, drilled: true } : sowing(order.crop, now, liters));
        if (last) goOn(world, WORK, last, field);
        else state.jobs.push(startJob(world, rig!, field, `Sowing ${field.name}`));
    }
}

/** Move the sowing along: called after each stretch of driving. */
export function sowStep(world: World): void {
    const state = world.resource(Sowing);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept.
        state.terrainVersion = terrain.version;
        shelveJobs(world, state.jobs);
        for (const { field } of [...state.waiting]) cancelSowing(world, field);
        state.jobs = [];
    }
    if (state.waiting.length) dispatch(world);
    state.jobs = stepJobs(world, WORK, state.jobs);
}

export const SowingPlugin: Plugin = {
    name: "Sowing",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(sowStep);
    },
};
