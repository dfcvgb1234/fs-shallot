import type { Plugin, World } from "@dylanebert/shallot";
import { today } from "../economy/clock";
import { canAfford, earn, formatMoney, spend } from "../economy/money";
import { isIdle } from "../hitching";
import { Intake } from "../planning/intake";
import { StructuresPlugin } from "../structures";
import { CROP, FIELD_ID, Terrain } from "../terrain";
import { Drill, Tractor, Trailer, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { freeDrivers } from "../workers";
import { type Crop, CROP_TYPES, type Field, Fields, FieldsPlugin, plant, polygonArea, soilYield, sowable, sowing, sowMonths, standingRipe, statsFor } from ".";
import { cropGrows } from "./cover";
import { crewStatus, type FieldWork, FieldWorks, findSplit, joinField, TOO_LITTLE, unfinished, wholeField } from "./crew";
import { Harvest, harvestStatus } from "./harvest";
import { balesOn } from "../bales";
import { Baling, balingOn } from "./baling";
import { Mowing, mowingOn } from "./mowing";
import { yieldFactor } from "./rotation";
import { soilFactor, Tilling, tillStatus } from "./tillage";
import { fertilizerFactor, treating, Treating } from "./treatment";
import { weedPressure } from "./weeds";
import { canGoOn, pickTractor, sendTractor, shelveJobs, stepJobs, type TractorJob, type TractorWork } from "./tractor-work";

/** A tractor sowing a field, or its share of one, with the widest seed drill it can pull. */
type SowJob = TractorJob<Drill>;

const WORK: TractorWork<Drill> = {
    verb: () => "Sow",
    task: (_, field) => `Sowing ${field.name}`,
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

/** The tractors sent to sow what a field grows now. */
function sowJobs(world: World, id: number): SowJob[] {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    return world.resource(Sowing).jobs.filter((job) => job.field === id && job.sown === field?.sown);
}

/** What the tractors sent to sow a field are doing, or whether it waits for one. */
export function sowStatus(world: World, id: number): SowStatus {
    if (world.resource(Sowing).waiting.some((order) => order.field === id)) return { state: "waiting", progress: 0 };
    const crew = crewStatus(sowJobs(world, id));
    if (!crew) return { state: "none" };
    return { state: crew.state === "working" ? "sowing" : crew.state, progress: crew.progress };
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
    return past * (field ? soilFactor(field) * fertilizerFactor(field) : 1) * groundYield(world, id, crop);
}

/** Liters a square meter of a field's soil gives of a crop, whatever grew on it before. */
export function groundYield(world: World, id: number, crop: Crop): number {
    const stats = statsFor(world, id);
    const { yield: best, soil } = CROP_TYPES[crop];
    return best * soilYield(stats?.suitability[soil] ?? 0, stats?.soil?.fertility ?? 0);
}

/** What is being done on a field, or lies on it, that keeps all other work off, or null. */
export function workedOn(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field) return "No such field";
    if (world.resource(Sowing).waiting.some((order) => order.field === id)) return "Waiting to be sown";
    if (beingSown(world, id)) return "Already being sown";
    const work = tillStatus(world, id).state;
    if (work === "waiting") return "Its soil waits to be worked";
    if (work !== "none" && work !== "returning") return "Its soil is being worked";
    const care = treating(world, id);
    if (care) return care;
    const hay = mowingOn(world, id) ?? balingOn(world, id);
    if (hay) return hay;
    return balesOn(world, id).length ? "Bales lie on it: collect them first" : null;
}

/** What keeps a field from being sown with anything now, or null. */
export function fieldBusy(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const work = workedOn(world, id);
    // Grass that was given up is stubble like any other.
    if (work || !field?.crop || (field.growth?.sward && field.bareSince !== null)) return work;
    const { state } = harvestStatus(world, id);
    return state === "done" || state === "returning" ? null : `Already growing ${CROP_TYPES[field.crop].grain}`;
}

/** Why a field can't be sown with a crop now, or null. */
export function sowProblem(world: World, id: number, crop: Crop): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const busy = fieldBusy(world, id);
    if (!field || busy) return busy;
    if (field.owner) return "It isn't your field";
    if (field.soil === "unbroken") return "Plough the new ground first";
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

/** The drills there are with a tractor to pull them, busy or not. */
function usableDrills(world: World): Drill[] {
    const { list } = world.resource(Vehicles);
    return list.filter(isDrill).filter((drill) => list.some((v) => v instanceof Tractor && v.canTow(drill)));
}

/** The kind of machine there is none of to sow with, or null. */
export function missingToSow(world: World): "seed drill" | "tractor" | null {
    if (!world.resource(Vehicles).list.some(isDrill)) return "seed drill";
    return usableDrills(world).length ? null : "tractor";
}

/** The widest a tractor here can sow in one pass, or null when nothing can. */
export function widestSowing(world: World): number | null {
    const widths = usableDrills(world).map((drill) => drill.sowingWidth);
    return widths.length ? Math.max(...widths) : null;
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

const pickSower = (world: World, field: Field) => pickTractor(world, field, world.resource(Sowing).jobs, isDrill);

/** Send tractors to the fields that wait, first come first served. */
function dispatch(world: World): void {
    const state = world.resource(Sowing);
    for (const order of [...state.waiting]) {
        const field = world.resource(Fields).list.find((f) => f.id === order.field);
        const late = !world.resource(Intake).sandbox && !sowable(order.crop, today(world));
        if (!field || field.sown !== order.sown || late) {
            cancelSowing(world, order.field);
            if (field && late) field.note = `No tractor, seed drill or worker was free to sow ${CROP_TYPES[order.crop].name.toLowerCase()} in time. The seed was paid back`;
            continue;
        }
        const sower = pickSower(world, field);
        if (!sower) return;
        state.waiting = state.waiting.filter((o) => o !== order);
        const now = today(world);
        const liters = expectedYield(world, field.id, order.crop);
        const { sandbox } = world.resource(Intake);
        const weeds = weedPressure(field, order.crop, now);
        plant(world, field.id, order.crop, sandbox ? { ...standingRipe(order.crop, now), yield: liters, drilled: true } : sowing(order.crop, now, liters, weeds));
        state.jobs = sendTractor(world, WORK, state.jobs, field, sower, wholeField(world, field, sower));
    }
}

/** The tractors that still have some of a field to sow. */
const seeding = (world: World, id: number) => sowJobs(world, id).filter(unfinished);

/** How sharing the sowing of a field between tractors works. The seed is paid and the crop begun already. */
const SowWork: FieldWork = {
    machine: "tractor and drill",
    crew: seeding,
    helpProblem(world, id) {
        const field = world.resource(Fields).list.find((f) => f.id === id);
        const crew = seeding(world, id);
        if (!field || !crew.length) return "Nothing is being sown";
        const sower = pickSower(world, field);
        if (!sower) return freeDrivers(world) <= 0 ? "No worker is free" : "No other tractor and seed drill are free";
        return findSplit(crew, sower) ? null : TOO_LITTLE;
    },
    sendHelp(world, id, saving) {
        const field = world.resource(Fields).list.find((f) => f.id === id);
        const sower = field && pickSower(world, field);
        const share = sower && joinField(world, field, seeding(world, id), sower, saving);
        if (!share) return false;
        const state = world.resource(Sowing);
        state.jobs = sendTractor(world, WORK, state.jobs, field, sower, share);
        world.resource(Fields).version++;
        return true;
    },
    spare(world) {
        const { jobs, waiting } = world.resource(Sowing);
        if (waiting.length || world.resource(Tilling).waiting.length || world.resource(Mowing).waiting.length || world.resource(Baling).waiting.length || world.resource(Treating).waiting.some((order) => !order.spare)) return false;
        if (jobs.some((job) => canGoOn(world, job))) return true;
        const idle = world.resource(Vehicles).list.filter(isIdle);
        const tractors = idle.filter((v): v is Tractor => v instanceof Tractor);
        const drills = idle.filter(isDrill);
        const able = tractors.filter((tractor) => drills.some((drill) => tractor.canTow(drill)));
        // While there is grain to fetch from the fields, one stays for a trailer, and somebody to fetch it.
        const trailers = idle.filter((v): v is Trailer => v instanceof Trailer);
        const harvesting = world.resource(Harvest).jobs.some((job) => !job.done);
        const hauling = harvesting && trailers.some((trailer) => tractors.some((tractor) => tractor.canTow(trailer)));
        return able.length > 0 && freeDrivers(world) > (harvesting ? 1 : 0) && (!hauling || tractors.length > 1);
    },
};

/** Move the sowing along: called after each stretch of driving. */
export function sowStep(world: World, seconds = 0): void {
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
    state.jobs = stepJobs(world, WORK, state.jobs, seconds);
}

export const SowingPlugin: Plugin = {
    name: "Sowing",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(sowStep);
        world.resource(FieldWorks).push(SowWork);
    },
};
