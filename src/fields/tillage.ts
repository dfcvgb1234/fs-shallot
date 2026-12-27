import type { Plugin, World } from "@dylanebert/shallot";
import { MONTH } from "../economy/clock";
import { findRig, nearest, type Rig } from "../hitching";
import { Intake } from "../planning/intake";
import { StructuresPlugin } from "../structures";
import { CUT, FIELD_ID, Terrain } from "../terrain";
import { Tillage, TILLAGE_GAIN, type TillageCategory, Tractor, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Field, Fields, FieldsPlugin, polygonArea, workSoil } from ".";
import { LANE_OVERLAP } from "./field-work";
import { center, type Point2 } from "./geometry";
import { fieldBusy } from "./sowing";
import { canGoOn, type FieldJob, type FieldWork, goOn, jobStatus, shelveJobs, startJob, stepJobs } from "./tractor-work";

/**
 * Working the soil between a harvest and the next sowing. Stubble has to be ploughed, cultivated or harrowed before
 * anything can be sown in it; worked soil can then be made a seedbed. Both add to what the next crop gives.
 */

/** What each kind of tool is called at work. */
export const TILLAGE: Record<TillageCategory, { verb: string; doing: string; tool: string }> = {
    plough: { verb: "Plough", doing: "Ploughing", tool: "plough" },
    cultivator: { verb: "Cultivate", doing: "Cultivating", tool: "stubble cultivator" },
    "disc-harrow": { verb: "Harrow", doing: "Harrowing", tool: "disc harrow" },
    seedbed: { verb: "Prepare seedbed", doing: "Preparing a seedbed on", tool: "seedbed cultivator" },
};
export const TILLAGE_CATEGORIES = Object.keys(TILLAGE) as TillageCategory[];

type TillJob = FieldJob<Tillage>;

/** A field to be worked once a tractor and a tool of the kind are free. */
interface TillOrder {
    field: number;
    /** Field.sown when it was ordered */
    sown: number;
    category: TillageCategory;
}

export const Tilling = { create: () => ({ jobs: [] as TillJob[], waiting: [] as TillOrder[], terrainVersion: -1 }) };

export type TillStatus =
    | { state: "none" }
    | { state: "waiting" | "fetching" | "travelling" | "working" | "returning"; progress: number; category: TillageCategory };

/** What the tractor sent to work a field's soil is doing, or whether the field waits for one. */
export function tillStatus(world: World, id: number): TillStatus {
    const { jobs, waiting } = world.resource(Tilling);
    const order = waiting.find((o) => o.field === id);
    if (order) return { state: "waiting", progress: 0, category: order.category };
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const job = jobs.find((j) => j.field === id && j.sown === field?.sown);
    return job ? { ...jobStatus(job), category: job.implement.category } : { state: "none" };
}

/** What the soil of a bare field multiplies the next crop's yield by. */
export function soilFactor({ soil, workedBy }: Pick<Field, "soil" | "workedBy">): number {
    if (soil === "stubble") return 1;
    return 1 + (workedBy ? TILLAGE_GAIN[workedBy] : 0) + (soil === "fine" ? TILLAGE_GAIN.seedbed : 0);
}

/** Whether a kind of tool is for a field's soil as it is now. */
export const suits = ({ soil }: Pick<Field, "soil">, category: TillageCategory): boolean =>
    category === "seedbed" ? soil === "worked" : soil === "stubble";

/** What a kind of tool does at best: the widest there is with a tractor that can pull it. */
export type UsableTools = Partial<Record<TillageCategory, Pick<Tillage, "workingWidth" | "workingSpeed">>>;

/** The kinds of soil tool there are with a tractor to pull them, busy or not. */
export function usableTools(world: World): UsableTools {
    const { list } = world.resource(Vehicles);
    const tractors = list.filter((v): v is Tractor => v instanceof Tractor);
    const usable: UsableTools = {};
    for (const tool of list) {
        if (!(tool instanceof Tillage) || !tractors.some((t) => t.canTow(tool))) continue;
        if (tool.workingWidth > (usable[tool.category]?.workingWidth ?? 0)) usable[tool.category] = tool;
    }
    return usable;
}

/** What to buy to work stubble at all, or null when there is something for it. */
export function missingToTill(world: World): string | null {
    const usable = usableTools(world);
    if (usable.plough || usable.cultivator || usable["disc-harrow"]) return null;
    return world.resource(Vehicles).list.some((v) => v instanceof Tillage && v.category !== "seedbed")
        ? "Buy a tractor strong enough to pull the soil tool"
        : "Buy a plough, stubble cultivator or disc harrow in the shop to work the stubble";
}

/** Months a tool takes over a field, with some for turning, and for getting there and back. */
const monthsFor = (area: number, { workingWidth, workingSpeed }: Pick<Tillage, "workingWidth" | "workingSpeed">) =>
    0.2 + (1.4 * area) / (workingWidth * LANE_OVERLAP * workingSpeed) / MONTH;
/** What sowing is reckoned to take: as a six-meter drill does. */
const DRILL = { workingWidth: 6, workingSpeed: 6 };

/**
 * The kind of tool to work a field with next when it has to be sown within `months`: for stubble the one that adds
 * most of those that leave time to sow, else the fastest; for worked soil the seedbed cultivator if there is time.
 */
export function chooseTool(usable: UsableTools, field: Pick<Field, "soil" | "points">, months: number): TillageCategory | null {
    const area = polygonArea(field.points);
    const fitting = TILLAGE_CATEGORIES.filter((c) => usable[c] && suits(field, c)).map((category) => ({ category, takes: monthsFor(area, usable[category]!) }));
    const inTime = fitting.filter(({ takes }) => takes + monthsFor(area, DRILL) <= months);
    if (inTime.length) return inTime.reduce((a, b) => (TILLAGE_GAIN[b.category] > TILLAGE_GAIN[a.category] ? b : a)).category;
    if (field.soil !== "stubble" || !fitting.length) return null;
    return fitting.reduce((a, b) => (b.takes < a.takes ? b : a)).category;
}

/** Which machine is missing for a kind of work, or null. Ones out working only make a field wait. */
function machineProblem(world: World, category: TillageCategory): string | null {
    if (usableTools(world)[category]) return null;
    const { tool } = TILLAGE[category];
    return world.resource(Vehicles).list.some((v) => v.category === category) ? `Buy a tractor strong enough to pull the ${tool}` : `Buy a ${tool} in the shop`;
}

/** Why a field's soil can't be worked with a kind of tool now, or null. */
export function tillProblem(world: World, id: number, category: TillageCategory): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const busy = fieldBusy(world, id);
    if (!field || busy) return busy;
    if (!suits(field, category)) return category !== "seedbed" ? "Its soil is worked already" : field.soil === "fine" ? "It is a seedbed already" : "Work the stubble into the soil first";
    // The sandbox can do without machines (see startTilling).
    return world.resource(Intake).sandbox ? null : machineProblem(world, category);
}

/**
 * Have a field's soil worked, as soon as a tractor and a tool of the kind are free. In the sandbox, without the
 * machines for it, it simply is.
 */
export function startTilling(world: World, id: number, category: TillageCategory): boolean {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || tillProblem(world, id, category)) return false;
    if (machineProblem(world, category)) {
        workSoil(world, field, category);
        return true;
    }
    world.resource(Tilling).waiting.push({ field: id, sown: field.sown, category });
    dispatch(world);
    world.resource(Fields).version++;
    return true;
}

/** Take back the order to work a field that still waits for a tractor. */
export function cancelTilling(world: World, id: number): void {
    const state = world.resource(Tilling);
    if (!state.waiting.some((o) => o.field === id)) return;
    state.waiting = state.waiting.filter((o) => o.field !== id);
    world.resource(Fields).version++;
}

/** The widest free tool of a kind that a free tractor can pull, with the nearest such tractor. */
function widestRig(world: World, near: Point2, category: TillageCategory): Rig<Tillage, Tractor> | null {
    const of = (v: Vehicle): v is Tillage => v instanceof Tillage && v.category === category;
    const widths = new Set(world.resource(Vehicles).list.filter(of).map((tool) => tool.workingWidth));
    for (const width of [...widths].sort((a, b) => b - a)) {
        const rig = findRig<Tillage, Tractor>(world, near, (v): v is Tillage => of(v) && v.workingWidth === width);
        if (rig) return rig;
    }
    return null;
}

/** Send tractors to the fields that wait, first come first served for each kind of tool. */
function dispatch(world: World): void {
    const state = world.resource(Tilling);
    const taken = new Set<TillageCategory>();
    for (const order of [...state.waiting]) {
        const { category } = order;
        const field = world.resource(Fields).list.find((f) => f.id === order.field);
        if (!field || field.sown !== order.sown || !suits(field, category)) {
            cancelTilling(world, order.field);
            continue;
        }
        if (taken.has(category)) continue;
        const middle = center(field.points);
        // One that is bringing such a tool back anyway goes straight on.
        const passing = state.jobs.filter((job) => job.implement.category === category && canGoOn(job));
        const tractor = nearest(passing.map((job) => job.tractor), middle);
        const last = passing.find((job) => job.tractor === tractor);
        const rig = last ? null : widestRig(world, middle, category);
        if (!last && !rig) {
            taken.add(category);
            continue;
        }
        state.waiting = state.waiting.filter((o) => o !== order);
        if (last) goOn(world, WORK, last, field);
        else state.jobs.push(startJob(world, rig!, field, `${TILLAGE[category].doing} ${field.name}`));
        world.resource(Fields).version++;
    }
}

const WORK: FieldWork<TillJob> = {
    verb: ({ implement }) => TILLAGE[implement.category].verb,
    task: ({ implement }, field) => `${TILLAGE[implement.category].doing} ${field.name}`,
    width: ({ implement }) => implement.workingWidth,
    // The stubble goes; a seedbed shows as CUT without CROP.
    mark: (_, { implement }) => (implement.category === "seedbed" ? (value) => (value & FIELD_ID) | CUT : (value) => value & FIELD_ID),
    setOut({ tractor, implement }, trip) {
        // It stops where the first lane begins, to open its wings.
        if (implement.folds) tractor.stopAt = trip.workFrom + 1;
    },
    finish(world, job, field) {
        workSoil(world, field, job.implement.category);
        job.sown = field.sown;
    },
};

/** Open a tool's wings on the field and fold them before it leaves, with the tractor waiting for them at both ends. */
function tendWings({ tractor, implement, stage, trip }: TillJob): void {
    implement.open = stage === "working" && trip !== null && tractor.target >= trip.workFrom && tractor.target < trip.workTo;
    if (!trip || !tractor.holding || !implement.ready) return;
    tractor.holding = false;
    if (implement.open) tractor.stopAt = trip.workTo;
}

/** Move the work on the soil along: called after each stretch of driving. */
export function tillStep(world: World): void {
    const state = world.resource(Tilling);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept.
        state.terrainVersion = terrain.version;
        shelveJobs(world, state.jobs);
        for (const job of state.jobs) job.implement.open = false;
        for (const { field } of [...state.waiting]) cancelTilling(world, field);
        state.jobs = [];
    }
    if (state.waiting.length) dispatch(world);
    state.jobs = stepJobs(world, WORK, state.jobs);
    for (const job of state.jobs) tendWings(job);
}

export const TillagePlugin: Plugin = {
    name: "Tillage",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(tillStep);
    },
};
