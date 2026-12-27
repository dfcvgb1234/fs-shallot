import type { Plugin, World } from "@dylanebert/shallot";
import { today } from "../economy/clock";
import { canAfford, earn, formatMoney, spend } from "../economy/money";
import { berthOf, canTurnBack, fetchImplement, findRig, nearest, returnImplement, shelve, unhitch } from "../hitching";
import { Intake } from "../planning/intake";
import { parkVehicle, StructuresPlugin } from "../structures";
import { CROP, FIELD_ID, Terrain } from "../terrain";
import { Drill, Tractor, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Crop, CROP_TYPES, type Field, Fields, FieldsPlugin, plant, polygonArea, soilYield, sowable, sowing, sowMonths, standingRipe, statsFor } from ".";
import { cropGrows } from "./cover";
import { type Cutter, type Departure, type FieldTrip, leaving, markSwath, planFieldTrip } from "./field-work";
import { center, type Point2 } from "./geometry";
import { harvestStatus } from "./harvest";
import { yieldFactor } from "./rotation";

/** Meters along the ground a drill's coulters sow at once. */
const COULTERS = 1;

/**
 * A tractor sowing one field. It fetches the widest seed drill it can pull from its bay, sows the field in lanes, and
 * brings the drill back before it parks, unless another field is waiting for one. One that folds is unfolded where it
 * enters the field, and folded again before it leaves.
 */
interface SowJob {
    tractor: Tractor;
    drill: Drill;
    field: number;
    /** Field.sown when it was sent out */
    sown: number;
    /** "working" is the trip to the field, over it and back with the drill; then the tractor parks */
    stage: "fetching" | "working" | "parking";
    trip: FieldTrip | null;
    /** meters of field work done */
    worked: number;
    /** the lane it is in, and how far along it is sown */
    lane: number;
    along: number;
}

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
    if (job.stage === "fetching") return { state: "fetching", progress: 0 };
    if (job.stage === "parking" || !job.trip || job.tractor.target >= job.trip.workTo) return { state: "returning", progress: 1 };
    const progress = Math.min(1, job.worked / Math.max(1, job.trip.total));
    return { state: job.tractor.target < job.trip.workFrom ? "travelling" : "sowing", progress };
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

/** Liters a square meter of a field gives of a crop sown after what stands or stood on it. */
export function expectedYield(world: World, id: number, crop: Crop): number {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const past = field ? yieldFactor(field.bareSince === null ? field.crop : field.previous, field.bareSince, crop, today(world)) : 1;
    return past * groundYield(world, id, crop);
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
    if (!field.crop) return null;
    const { state } = harvestStatus(world, id);
    return state === "done" || state === "returning" ? null : `Already growing ${CROP_TYPES[field.crop].grain}`;
}

/** Why a field can't be sown with a crop now, or null. */
export function sowProblem(world: World, id: number, crop: Crop): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const busy = fieldBusy(world, id);
    if (!field || busy) return busy;
    // The sandbox can do without machines (see startSowing), money and the calendar.
    if (world.resource(Intake).sandbox) return null;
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
        const passing = state.jobs.filter((job) => job.stage === "working" && (!job.trip || job.tractor.target >= job.trip.workTo) && canTurnBack(job.tractor));
        const tractor = nearest(passing.map((job) => job.tractor), middle);
        const last = passing.find((job) => job.tractor === tractor);
        const rig = last ? null : findRig(world, middle, isDrill, (drill) => drill.sowingWidth);
        if (!last && !rig) return;
        state.waiting = state.waiting.filter((o) => o !== order);
        const now = today(world);
        const liters = expectedYield(world, field.id, order.crop);
        const { sandbox } = world.resource(Intake);
        plant(world, field.id, order.crop, sandbox ? { ...standingRipe(order.crop, now), yield: liters, drilled: true } : sowing(order.crop, now, liters));
        const fresh = { field: field.id, sown: field.sown, trip: null, worked: 0, lane: -1, along: 0 };
        if (last) {
            Object.assign(last, fresh);
            last.drill.task = `Sowing ${field.name}`;
            setOut(world, last, field, { from: last.tractor.position, exit: [] });
        } else {
            const { tractor, implement } = rig!;
            state.jobs.push({ ...fresh, tractor, drill: implement, stage: "fetching" });
            fetchImplement(world, rig!, `Sowing ${field.name}`);
        }
    }
}

/** Drive to the field with the drill on, sow it, and back to where the drill is kept. */
function setOut(world: World, job: SowJob, field: Field, departure: Departure): void {
    const { tractor, drill } = job;
    const cutter: Cutter = { workWidth: drill.sowingWidth, reach: 2 * (tractor.reachTo(drill) - drill.coulters) + COULTERS };
    job.trip = planFieldTrip(world, field, tractor, cutter, berthOf(world, drill, tractor)!, "Sow", departure);
    tractor.task = `Sowing ${field.name}`;
    tractor.onMove = (from, to) => sowBehind(world, job, from, to);
    tractor.drive(job.trip.path);
    if (drill.folds) tractor.stopAt = job.trip.workFrom;
}

/** Drive the lanes: the ground is sown along the middle of the lane, as far as the drill has come. */
function sowBehind(world: World, job: SowJob, from: Point2, to: Point2): void {
    const { tractor, drill, trip } = job;
    const i = tractor.target;
    if (!trip || i < trip.workFrom || i >= trip.workTo) return;
    job.worked += Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (!tractor.path[i]!.working) return;
    const [a, b] = [tractor.path[i - 1]!, tractor.path[i]!];
    const heading = Math.atan2(b.x - a.x, b.z - a.z);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const [x, z] = drill.toWorld(0, drill.coulters);
    const reached = (x - a.x) * sin + (z - a.z) * cos;
    if (job.lane !== i) {
        job.lane = i;
        job.along = Math.min(0, reached);
    }
    if (reached <= job.along) return;
    const at = (along: number): Point2 => [a.x + sin * along, a.z + cos * along];
    const map = world.resource(Terrain).map!;
    const cutter: Cutter = { workWidth: drill.sowingWidth, reach: COULTERS };
    markSwath(world, job.field, at(job.along), at(reached), heading, cutter, (value, x, z) => {
        const bare = value & FIELD_ID;
        return cropGrows(map, x, z) ? bare | CROP : bare;
    });
    job.along = reached;
}

/** Have the drill's wings out on the field and folded elsewhere, with the tractor standing while they move. */
function foldWings({ tractor, drill, trip, stage }: SowJob): void {
    if (stage !== "working" || !drill.folds) return;
    drill.unfold = trip !== null && tractor.target >= trip.workFrom && tractor.target < trip.workTo;
    tractor.holding = !drill.ready;
    if (drill.unfold) tractor.stopAt = trip!.workTo;
}

/** Move the sowing along: called after each stretch of driving. */
export function sowStep(world: World): void {
    const state = world.resource(Sowing);
    const terrain = world.resource(Terrain);
    const fields = world.resource(Fields);
    const rigOf = ({ tractor, drill }: SowJob) => ({ tractor, implement: drill });
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept.
        state.terrainVersion = terrain.version;
        for (const job of state.jobs) shelve(world, rigOf(job));
        for (const { field } of [...state.waiting]) cancelSowing(world, field);
        state.jobs = [];
    }
    if (state.waiting.length) dispatch(world);
    for (const job of state.jobs) {
        const { tractor, drill } = job;
        const field = fields.list.find((f) => f.id === job.field);
        const wanted = field?.sown === job.sown;
        if (!wanted && job.stage === "working" && job.trip) {
            // The field was cleared or deleted: bring the drill back.
            job.trip = null;
            returnImplement(world, rigOf(job), { from: tractor.position, exit: [] });
        }
        foldWings(job);
        if (tractor.moving) continue;
        if (job.stage === "fetching") {
            tractor.couple(drill);
            job.stage = "working";
            const departure = leaving(tractor, berthOf(world, drill, tractor)!);
            if (wanted) setOut(world, job, field!, departure);
        } else if (job.stage === "working") {
            job.stage = "parking";
            job.trip = null;
            unhitch(world, rigOf(job));
        } else parkVehicle(world, tractor);
        fields.version++;
    }
    state.jobs = state.jobs.filter((job) => job.tractor.task !== null);
}

export const SowingPlugin: Plugin = {
    name: "Sowing",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(sowStep);
    },
};
