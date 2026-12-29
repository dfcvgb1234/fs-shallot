import type { Plugin, World } from "@dylanebert/shallot";
import { notAllowed } from "../contracts/state";
import { MONTH } from "../economy/clock";
import { BALE_SIZES, type BaleGood, Bales, balesOn, clearBales, dropBale } from "../bales";
import { StructuresPlugin } from "../structures";
import { Ground, STRAW, Terrain } from "../terrain";
import { Baler, Tractor, TakingUp, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Field, Fields, FieldsPlugin } from ".";
import { changeCells } from "./cover";
import { crewStatus, wholeField } from "./crew";
import { approachField, followRows, type Lane, laneMeters, STRAW_WIDTH } from "./field-work";
import { type Point2, pointInPolygon } from "./geometry";
import { fieldBusy, workedOn } from "./sowing";
import { pickTractor, sendTractor, shelveJobs, stepJobs, type TractorJob, takeUpJobs, type TractorWork } from "./tractor-work";

/**
 * Baling the straw a harvest left in rows, and the hay a mower did. The baler follows the combine's or mower's own lanes, so a narrow pickup is enough
 * behind the widest header, and drops a bale each time it has enough for one. What is left over stays in it for
 * the next field, unless that is to be baled for something else.
 */

type BaleJob = TractorJob<Baler>;

/** A field to be baled once a tractor and a baler are free. */
interface BaleOrder {
    field: number;
    /** Field.sown when it was ordered */
    sown: number;
}

export const Baling = { create: () => ({ jobs: [] as BaleJob[], waiting: [] as BaleOrder[], terrainVersion: -1 }) };

/** What lies in rows on a field, or would: hay where grass grows. */
export const lyingOn = ({ crop }: Pick<Field, "crop">): BaleGood => (crop === "grass" ? "hay" : "straw");

export type BaleStatus = { state: "none" } | { state: "waiting" | "fetching" | "travelling" | "working" | "returning"; progress: number };

/** What the tractor sent to bale a field's straw or hay is doing, or whether the field waits for one. */
export function baleStatus(world: World, id: number): BaleStatus {
    const { jobs, waiting } = world.resource(Baling);
    if (waiting.some((o) => o.field === id)) return { state: "waiting", progress: 0 };
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const job = jobs.find((j) => j.field === id && j.sown === field?.sown);
    return job ? (crewStatus([job]) as { state: "working"; progress: number }) : { state: "none" };
}

/** Which machine is missing to bale at all, or null. Ones out working only make a field wait. */
export function missingToBale(world: World): string | null {
    const { list } = world.resource(Vehicles);
    const balers = list.filter((v): v is Baler => v instanceof Baler);
    if (!balers.length) return "Buy a baler in the shop";
    return list.some((v) => v instanceof Tractor && balers.some((b) => v.canTow(b))) ? null : "Buy a tractor strong enough to drive the baler";
}

/** Why a field's straw or hay can't be baled now, or null. */
export function baleProblem(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    // Grass grows on under its hay.
    const busy = field?.crop === "grass" ? workedOn(world, id) : fieldBusy(world, id);
    if (!field || busy) return busy;
    const barred = notAllowed(world, field, "bale");
    if (barred) return barred;
    if (!field.straw) return `There is no ${lyingOn(field)} on it`;
    return missingToBale(world);
}

/** What baling keeps others from doing on a field, or null. */
export function balingOn(world: World, id: number): string | null {
    const { state } = baleStatus(world, id);
    if (state === "none" || state === "returning") return null;
    const good = lyingOn(world.resource(Fields).list.find((f) => f.id === id)!);
    return state === "waiting" ? `Its ${good} waits to be baled` : `Its ${good} is being baled`;
}

/** Have a field's straw or hay baled, as soon as a tractor and a baler are free. */
export function startBaling(world: World, id: number): boolean {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || baleProblem(world, id)) return false;
    world.resource(Baling).waiting.push({ field: id, sown: field.sown });
    dispatch(world);
    world.resource(Fields).version++;
    return true;
}

/** Take back the order to bale a field that still waits for a tractor. */
export function cancelBaling(world: World, id: number): void {
    const state = world.resource(Baling);
    if (!state.waiting.some((o) => o.field === id)) return;
    state.waiting = state.waiting.filter((o) => o.field !== id);
    world.resource(Fields).version++;
}

/** Months it takes to bale a field's straw and to bring the bales in, at a guess, with the quickest baler there is. */
export function balingMonths(world: World, { straw }: Pick<Field, "straw">): number {
    const speeds = world.resource(Vehicles).list.flatMap((v) => (v instanceof Baler ? v.workingSpeed : []));
    if (!straw || !speeds.length) return 0;
    // The trailer drives past every row as well, about as fast. The rest is for turning, and for getting there and back.
    return 0.6 + (1.4 * 2 * laneMeters(straw.rows)) / Math.max(...speeds) / MONTH;
}

/** Send tractors to the fields that wait, first come first served. */
function dispatch(world: World): void {
    const state = world.resource(Baling);
    for (const order of [...state.waiting]) {
        const field = world.resource(Fields).list.find((f) => f.id === order.field);
        if (!field?.straw || field.sown !== order.sown) {
            cancelBaling(world, order.field);
            continue;
        }
        const machine = pickTractor(world, field, state.jobs, (v): v is Baler => v instanceof Baler);
        if (!machine) return;
        state.waiting = state.waiting.filter((o) => o !== order);
        const { entry } = approachField(world, field, machine.vehicle, machine.from);
        const lanes = followRows(field.straw.rows, entry, machine.cutter.reach);
        state.jobs = sendTractor(world, WORK, state.jobs, field, machine, wholeField(world, field, machine, lanes));
        world.resource(Fields).version++;
    }
}

/** Meters left between one bale and the next. */
const GAP = 0.5;

/** Drop a bale off the chute if there is straw for one and room for it: on the field, and clear of the one before. */
function press(world: World, field: Field, baler: Baler): void {
    const { mass, length } = baler.bale;
    if (baler.chamber < mass - 1e-6) return;
    const at = baler.toWorld(...baler.chute);
    const last = balesOn(world, field.id).at(-1);
    if (!pointInPolygon(...at, field.points) || (last && Math.hypot(last.at[0] - at[0], last.at[1] - at[1]) < length + GAP)) return;
    baler.chamber -= mass;
    dropBale(world, field.id, { kind: baler.bales, good: baler.good, at, heading: baler.shownHeading });
}

/** Drop what there is still straw for once the field is done: back along its last lanes, wherever there is room. */
function empty(world: World, field: Field, baler: Baler, lanes: readonly Lane[]): void {
    const { mass, length } = BALE_SIZES[baler.bales];
    const clear = (at: Point2) => pointInPolygon(...at, field.points) && balesOn(world, field.id).every((b) => Math.hypot(b.at[0] - at[0], b.at[1] - at[1]) >= length + GAP);
    for (const { start, end } of [...lanes].reverse()) {
        const heading = Math.atan2(end[0] - start[0], end[1] - start[1]);
        const [sin, cos, aside] = [Math.sin(heading), Math.cos(heading), baler.chute[0]];
        for (let back = 0; back < Math.hypot(end[0] - start[0], end[1] - start[1]) && baler.chamber >= mass - 1e-6; back += 0.5) {
            const at: Point2 = [end[0] - sin * back + cos * aside, end[1] - cos * back - sin * aside];
            if (!clear(at)) continue;
            baler.chamber -= mass;
            dropBale(world, field.id, { kind: baler.bales, good: baler.good, at, heading });
        }
    }
}

/** Have a baler go on with straw or hay: what it still had of the other is thrown out, for it makes no mixed bales. */
function begin(baler: Baler, good: BaleGood): void {
    if (baler.good !== good) Object.assign(baler, { good, chamber: 0 });
}

const WORK: TractorWork<Baler> = {
    verb: () => "Bale",
    task: (_, field) => `Baling ${field.name}`,
    // The pickup sweeps a whole row together, whichever way it lies over the cells.
    width: STRAW_WIDTH + 0.6,
    mark: () => (value) => value & ~STRAW,
    passed(world, { tool }, field, marked) {
        const { straw } = field;
        begin(tool, lyingOn(field));
        if (straw && marked > 0) {
            const taken = marked >= straw.cells ? straw.kg : (straw.kg * marked) / straw.cells;
            straw.kg -= taken;
            straw.cells = Math.max(0, straw.cells - marked);
            tool.chamber += taken;
        }
        press(world, field, tool);
    },
    finish(world, job, field) {
        changeCells(world.resource(Ground).cover, field, (value) => value & ~STRAW);
        begin(job.tool, lyingOn(field));
        job.tool.chamber += field.straw?.kg ?? 0;
        field.straw = null;
        empty(world, field, job.tool, job.lanes);
    },
};

/** Move the baling along: called after each stretch of driving. */
export function baleStep(world: World, seconds = 0): void {
    const state = world.resource(Baling);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept, and nothing lies on the fields.
        state.terrainVersion = terrain.version;
        shelveJobs(world, state.jobs);
        for (const { field } of [...state.waiting]) cancelBaling(world, field);
        state.jobs = [];
        for (const id of [...world.resource(Bales).onFields.keys()]) clearBales(world, id);
    }
    // What lay on a field that is gone goes with it.
    const { list } = world.resource(Fields);
    for (const id of [...world.resource(Bales).onFields.keys()]) if (!list.some((f) => f.id === id)) clearBales(world, id);
    if (state.waiting.length) dispatch(world);
    state.jobs = stepJobs(world, WORK, state.jobs, seconds);
}

export const BalingPlugin: Plugin = {
    name: "Baling",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(baleStep);
        world.resource(TakingUp).push((w) => takeUpJobs(w, WORK, w.resource(Baling).jobs));
    },
};
