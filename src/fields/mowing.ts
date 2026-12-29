import type { Plugin, World } from "@dylanebert/shallot";
import { notAllowed } from "../contracts/state";
import { monthText, today } from "../economy/clock";
import { isIdle } from "../hitching";
import { StructuresPlugin } from "../structures";
import { CROP, CUT, STRAW, Terrain } from "../terrain";
import { Mower, Tractor, type Vehicle, TakingUp, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { weatherLoss } from "../weather/loss";
import { tooWetToCut, wetProblem } from "../weather/state";
import { freeDrivers } from "../workers";
import { type Field, Fields, FieldsPlugin, shareLeft } from ".";
import { balesOn } from "../bales";
import { Baling, balingOn } from "./baling";
import { crewStatus, type FieldWork, FieldWorks, findSplit, joinField, type ShareState, shareState, TOO_LITTLE, unfinished, wholeField } from "./crew";
import { type Lane, resized, STRAW_WIDTH } from "./field-work";
import { Harvest } from "./harvest";
import { irrigating } from "./irrigation";
import { waitOutRain } from "./rain";
import { beingSown, sowingWaits } from "./sowing";
import { hasSward, mown } from "./sward";
import { Tilling } from "./tillage";
import { canGoOn, pickTractor, sendTractor, shelveJobs, stepJobs, type TractorJob, takeUpJobs, type TractorWork } from "./tractor-work";
import { treating, treatingWaits } from "./treatment";
import { weedLoss } from "./weeds";

/**
 * Mowing grass for hay. A mower lays what it cuts to one side, so that two of its lanes make one row for the baler
 * (see ./baling). Once all of the field is cut the grass grows again.
 */

/** A tractor mowing a field, or its share of one. */
type MowJob = TractorJob<Mower>;

/** A field to be mown once a tractor and a mower are free, and it is dry. */
interface MowOrder {
    field: number;
    /** Field.sown when it was ordered */
    sown: number;
}

export const Mowing = { create: () => ({ jobs: [] as MowJob[], waiting: [] as MowOrder[], terrainVersion: -1 }) };

const fieldOf = (world: World, id: number) => world.resource(Fields).list.find((f) => f.id === id);
const isMower = (vehicle: Vehicle): vehicle is Mower => vehicle instanceof Mower;

/** The tractors sent to mow the grass a field has now. */
function mowJobs(world: World, id: number): MowJob[] {
    const field = fieldOf(world, id);
    return world.resource(Mowing).jobs.filter((job) => job.field === id && job.sown === field?.sown);
}

/** "ordered" is a field that waits for a tractor, or to be dry; "waiting" is a mower that is rained off in its lanes. */
export type MowStatus = { state: "none" } | { state: "ordered" | "fetching" | "travelling" | "mowing" | "waiting" | "returning"; progress: number };

const mowerState = (job: MowJob): ShareState => (job.stage === "working" && job.vehicle.heldUp ? "waiting" : shareState(job));

/** What the tractors sent to mow a field are doing, or whether it waits for one. */
export function mowingStatus(world: World, id: number): MowStatus {
    if (world.resource(Mowing).waiting.some((order) => order.field === id)) return { state: "ordered", progress: 0 };
    const jobs = mowJobs(world, id);
    const cutting = jobs.filter((job) => !job.cleared);
    // Those of the last cut may still be on their way home when the next is due.
    const crew = crewStatus(cutting.length ? cutting : jobs, mowerState);
    if (!crew) return { state: "none" };
    return { state: crew.state === "working" ? "mowing" : crew.state, progress: crew.progress };
}

/** What mowing keeps others from doing on a field, or null. */
export function mowingOn(world: World, id: number): string | null {
    const { state } = mowingStatus(world, id);
    if (state === "none" || state === "returning") return null;
    return state === "ordered" ? "Its grass waits to be mown" : "Its grass is being mown";
}

/** The kind of machine there is none of to mow with, or null. */
export function missingToMow(world: World): "mower" | "tractor" | null {
    const { list } = world.resource(Vehicles);
    const mowers = list.filter(isMower);
    if (!mowers.length) return "mower";
    return list.some((v) => v instanceof Tractor && mowers.some((mower) => v.canTow(mower))) ? null : "tractor";
}

/** Why a field can't be mown now, or null. Machines that are out working only make it wait. */
export function mowingProblem(world: World, id: number): string | null {
    const field = fieldOf(world, id);
    if (!field) return "No such field";
    const barred = notAllowed(world, field, "mow");
    if (barred) return barred;
    if (!hasSward(field)) return "No grass grows on it";
    if (beingSown(world, id)) return "Still being sown";
    const busy = mowingOn(world, id) ?? treating(world, id) ?? irrigating(world, id) ?? balingOn(world, id);
    if (busy) return busy;
    if (field.straw) return "Bale its hay first";
    if (balesOn(world, id).length) return "Bales lie on it: collect them first";
    const now = today(world);
    if (field.growth!.ripe > now) return `Ready to cut in ${monthText(field.growth!.ripe, now)}`;
    const missing = missingToMow(world);
    // What there is to buy comes first: rain passes by itself.
    return missing ? (missing === "mower" ? "Buy a mower in the shop" : "Buy a tractor strong enough to drive the mower") : wetProblem(world, "mow");
}

/** Have a field mown, as soon as a tractor and a mower are free. */
export function startMowing(world: World, id: number): boolean {
    const field = fieldOf(world, id);
    if (!field || mowingProblem(world, id)) return false;
    world.resource(Mowing).waiting.push({ field: id, sown: field.sown });
    dispatch(world);
    world.resource(Fields).version++;
    return true;
}

/** Take back the order to mow a field that still waits for a tractor. */
export function cancelMowing(world: World, id: number): void {
    const state = world.resource(Mowing);
    if (!state.waiting.some((o) => o.field === id)) return;
    state.waiting = state.waiting.filter((o) => o.field !== id);
    world.resource(Fields).version++;
}

const pickMower = (world: World, field: Field) => pickTractor(world, field, world.resource(Mowing).jobs, isMower);

/** Send tractors to the fields that wait, first come first served. */
function dispatch(world: World): void {
    const state = world.resource(Mowing);
    const now = today(world);
    for (const order of [...state.waiting]) {
        const field = fieldOf(world, order.field);
        const late = field?.growth && field.growth.ripe > now;
        if (!field || field.sown !== order.sown || !hasSward(field) || late) {
            cancelMowing(world, order.field);
            if (field && late) field.note = "It wasn't mown in time: no tractor, mower or worker was free on a dry day";
            continue;
        }
        if (tooWetToCut(world)) return;
        if (irrigating(world, order.field)) continue;
        const machine = pickMower(world, field);
        if (!machine) return;
        state.waiting = state.waiting.filter((o) => o !== order);
        // From now on it gets no poorer, and loses nothing more.
        field.growth!.kept = shareLeft(field.growth!, now);
        state.jobs = sendTractor(world, WORK, state.jobs, field, machine, wholeField(world, field, machine));
        world.resource(Fields).version++;
    }
}

/** kg of hay a square meter of a field's grass gives if it is cut at a date. */
export function hayYield({ growth }: Field, now: number): number {
    return growth!.yield * shareLeft(growth!, now) * (1 - weedLoss(growth!, now)) * (1 - weatherLoss(growth!));
}

/** The row that lies between a lane and the one it makes a row with, or along it when that is the last alone. */
export function rowOf(lanes: readonly Lane[], i: number): Lane {
    const [lane, other] = [lanes[i]!, lanes[i ^ 1]];
    if (!other) return lane;
    const [dx, dz] = [lane.end[0] - lane.start[0], lane.end[1] - lane.start[1]];
    const length = Math.hypot(dx, dz) || 1;
    const [x, z] = [dx / length, dz / length];
    const from = ([px, pz]: readonly [number, number]) => [px - lane.start[0], pz - lane.start[1]] as const;
    const along = (p: readonly [number, number]) => from(p)[0] * x + from(p)[1] * z;
    const ends = [0, length, along(other.start), along(other.end)];
    const aside = (from(other.start)[0] * z - from(other.start)[1] * x) / 2;
    const at = (by: number): [number, number] => [lane.start[0] + x * by + z * aside, lane.start[1] + z * by - x * aside];
    return { start: at(Math.min(...ends)), end: at(Math.max(...ends)), across: (lane.across + other.across) / 2 };
}

const WORK: TractorWork<Mower> = {
    verb: () => "Mow",
    task: (_, field) => `Mowing ${field.name}`,
    mark(world, _, job, field) {
        const { vehicle, lanes, workFrom } = job;
        // Each lane is two waypoints: to its start, and along it.
        const { start, end } = rowOf(lanes, Math.min(lanes.length - 1, Math.floor((vehicle.target - workFrom) / 2)));
        const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
        const straw = field && (field.straw ??= { kg: 0, cells: 0, rows: [] });
        return (value, x, z) => {
            if ((value & (CROP | CUT)) !== CROP) return value;
            const aside = Math.abs((x - start[0]) * (end[1] - start[1]) - (z - start[1]) * (end[0] - start[0])) / length;
            if (!straw || aside > STRAW_WIDTH / 2) return value | CUT;
            straw.cells++;
            return value | CUT | STRAW;
        };
    },
    passed(world, _, field, marked) {
        field.straw!.kg += marked * hayYield(field, today(world));
    },
    finish(world, job, field) {
        const { lanes, cutter } = job;
        field.straw?.rows.push(...lanes.flatMap((_, i) => (i % 2 ? [] : resized(rowOf(lanes, i), -cutter.reach / 2))));
        if (mowJobs(world, field.id).every((other) => other.cleared)) mown(world, field);
    },
};

/** The tractors that still have some of a field to mow. */
const cutting = (world: World, id: number) => mowJobs(world, id).filter((job) => !job.cleared && unfinished(job));

/** How sharing the mowing of a field between tractors works. */
export const MowWork: FieldWork = {
    machine: "tractor and mower",
    crew: cutting,
    helpProblem(world, id) {
        const field = fieldOf(world, id);
        const crew = cutting(world, id);
        if (!field || !crew.length) return "Nothing is being mown";
        const wet = wetProblem(world, "mow");
        if (wet) return wet;
        const machine = pickMower(world, field);
        if (!machine) return freeDrivers(world) <= 0 ? "No worker is free" : "No other tractor and mower are free";
        return findSplit(crew, machine) ? null : TOO_LITTLE;
    },
    sendHelp(world, id, saving) {
        const field = fieldOf(world, id);
        const machine = field && !tooWetToCut(world) && pickMower(world, field);
        const share = machine && joinField(world, field, cutting(world, id), machine, saving);
        if (!share) return false;
        const state = world.resource(Mowing);
        state.jobs = sendTractor(world, WORK, state.jobs, field, machine, share);
        world.resource(Fields).version++;
        return true;
    },
    spare(world) {
        const { jobs, waiting } = world.resource(Mowing);
        if (tooWetToCut(world) || waiting.length || sowingWaits(world) || [Tilling, Baling].some((kind) => world.resource<{ waiting: readonly unknown[] }>(kind).waiting.length > 0)) return false;
        if (treatingWaits(world)) return false;
        if (jobs.some((job) => canGoOn(world, job))) return true;
        const idle = world.resource(Vehicles).list.filter(isIdle);
        const mowers = idle.filter(isMower);
        const tractors = idle.filter((v) => v instanceof Tractor);
        // While grain is harvested, one tractor stays to haul it, and somebody to drive.
        const busy = world.resource(Harvest).jobs.some((job) => !job.done) ? 1 : 0;
        return tractors.some((tractor) => mowers.some((mower) => tractor.canTow(mower))) && tractors.length > busy && freeDrivers(world) > busy;
    },
};

/** Move the mowing along: called after each stretch of driving. */
export function mowStep(world: World, seconds = 0): void {
    const state = world.resource(Mowing);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept.
        state.terrainVersion = terrain.version;
        shelveJobs(world, state.jobs);
        for (const { field } of [...state.waiting]) cancelMowing(world, field);
        state.jobs = [];
    }
    if (state.waiting.length) dispatch(world);
    waitOutRain(world, state.jobs);
    state.jobs = stepJobs(world, WORK, state.jobs, seconds);
}

export const MowingPlugin: Plugin = {
    name: "Mowing",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(mowStep);
        world.resource(TakingUp).push((w) => takeUpJobs(w, WORK, w.resource(Mowing).jobs));
        world.resource(FieldWorks).push(MowWork);
    },
};
