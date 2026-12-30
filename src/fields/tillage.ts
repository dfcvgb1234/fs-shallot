import type { Plugin, World } from "@dylanebert/shallot";
import { notAllowed } from "../contracts/state";
import { MONTH } from "../economy/clock";
import { Intake } from "../planning/intake";
import { StructuresPlugin } from "../structures";
import { CUT, FIELD_ID, Terrain } from "../terrain";
import { Tillage, TILLAGE_GAIN, type TillageCategory, Tractor, type Vehicle, TakingUp, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Field, Fields, FieldsPlugin, polygonArea, workSoil } from ".";
import { crewStatus, wholeField } from "./crew";
import { LANE_OVERLAP } from "./field-work";
import { fieldBusy } from "./sowing";
import { pickTractor, sendTractor, shelveJobs, stepJobs, type TractorJob, takeUpJobs, type TractorWork } from "./tractor-work";

/**
 * Working the soil between a harvest and the next sowing. Stubble has to be ploughed, cultivated or harrowed before
 * anything can be sown in it; worked soil can then be made a seedbed. Both add to what the next crop gives.
 * A new field starts as unbroken meadow, which only a plough makes a field of.
 */

/** What each kind of tool is called at work. */
export const TILLAGE: Record<TillageCategory, { verb: string; doing: string; tool: string }> = {
    plough: { verb: "Plough", doing: "Ploughing", tool: "plough" },
    cultivator: { verb: "Cultivate", doing: "Cultivating", tool: "stubble cultivator" },
    "disc-harrow": { verb: "Harrow", doing: "Harrowing", tool: "disc harrow" },
    seedbed: { verb: "Prepare seedbed", doing: "Preparing a seedbed on", tool: "seedbed cultivator" },
};
export const TILLAGE_CATEGORIES = Object.keys(TILLAGE) as TillageCategory[];

type TillJob = TractorJob<Tillage>;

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
    return job ? { ...(crewStatus([job]) as { state: "working"; progress: number }), category: job.tool.category } : { state: "none" };
}

/** What the soil of a bare field multiplies the next crop's yield by. */
export function soilFactor({ soil, workedBy }: Pick<Field, "soil" | "workedBy">): number {
    if (soil === "stubble" || soil === "unbroken") return 1;
    return 1 + (workedBy ? TILLAGE_GAIN[workedBy] : 0) + (soil === "fine" ? TILLAGE_GAIN.seedbed : 0);
}

/** Whether a kind of tool is for a field's soil as it is now. */
export const suits = ({ soil }: Pick<Field, "soil">, category: TillageCategory): boolean =>
    category === "seedbed" ? soil === "worked" : soil === "stubble" || (soil === "unbroken" && category === "plough");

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

/** What to buy to break new ground, or null when there is a plough with a tractor to pull it, busy or not. */
export function ploughProblem(world: World): string | null {
    const { list } = world.resource(Vehicles);
    const neither = !list.some((v) => v instanceof Tractor || v.category === "plough");
    return neither ? "Buy a tractor and a plough in the shop" : machineProblem(world, "plough");
}

/** What to buy to work a field's stubble or new ground at all, or null when there is something for it. */
export function missingToTill(world: World, { soil }: Pick<Field, "soil">): string | null {
    if (soil === "unbroken") return ploughProblem(world);
    const usable = usableTools(world);
    if (usable.plough || usable.cultivator || usable["disc-harrow"]) return null;
    return world.resource(Vehicles).list.some((v) => v instanceof Tillage && v.category !== "seedbed")
        ? "Buy a tractor strong enough to pull the soil tool"
        : "Buy a plough, stubble cultivator or disc harrow in the shop to work the stubble";
}

/** Months a tool takes over a field, with some for turning, and for getting there and back. */
const monthsFor = (area: number, { workingWidth, workingSpeed }: Pick<Tillage, "workingWidth" | "workingSpeed">) =>
    0.2 + (1.4 * area) / (workingWidth * LANE_OVERLAP * workingSpeed) / MONTH;
/** Months it takes to work a field's stubble with the quickest tool there is, and to sow it with a drill `sowingWidth` wide. */
export function monthsToSow(usable: UsableTools, { points }: Pick<Field, "points">, sowingWidth = 4): number {
    const area = polygonArea(points);
    const tools = (["plough", "cultivator", "disc-harrow"] as const).flatMap((c) => usable[c] ?? []);
    return (tools.length ? Math.min(...tools.map((tool) => monthsFor(area, tool))) : 0) + monthsFor(area, { workingWidth: sowingWidth, workingSpeed: 6 });
}

/**
 * The kind of tool to work a field with next when it has to be sown within `months`: for new ground a plough; for stubble the one that adds
 * most of those that leave time to sow, else the fastest; for worked soil the seedbed cultivator if there is time. `sowingWidth` is that
 * of the drill to come, by default the narrowest.
 */
export function chooseTool(usable: UsableTools, field: Pick<Field, "soil" | "points">, months: number, sowingWidth = 4): TillageCategory | null {
    const area = polygonArea(field.points);
    const fitting = TILLAGE_CATEGORIES.filter((c) => usable[c] && suits(field, c)).map((category) => ({ category, takes: monthsFor(area, usable[category]!) }));
    const sowing = monthsFor(area, { workingWidth: sowingWidth, workingSpeed: 6 });
    const inTime = fitting.filter(({ takes }) => takes + sowing <= months);
    if (inTime.length) return inTime.reduce((a, b) => (TILLAGE_GAIN[b.category] > TILLAGE_GAIN[a.category] ? b : a)).category;
    if (field.soil === "worked" || !fitting.length) return null;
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
    const barred = notAllowed(world, field, category === "seedbed" ? "seedbed" : category === "plough" ? "plough" : "cultivate");
    if (barred) return barred;
    if (!suits(field, category) && field.soil === "unbroken") return "Plough the new ground first";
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
        const machine = pickTractor(world, field, state.jobs, (v): v is Tillage => v instanceof Tillage && v.category === category);
        if (!machine) {
            taken.add(category);
            continue;
        }
        state.waiting = state.waiting.filter((o) => o !== order);
        state.jobs = sendTractor(world, WORK, state.jobs, field, machine, wholeField(world, field, machine));
        world.resource(Fields).version++;
    }
}

const WORK: TractorWork<Tillage> = {
    verb: ({ category }) => TILLAGE[category].verb,
    task: ({ category }, field) => `${TILLAGE[category].doing} ${field.name}`,
    // The stubble or meadow goes; a seedbed shows as CUT without CROP.
    mark: (_, { category }) => (category === "seedbed" ? (value) => (value & FIELD_ID) | CUT : (value) => value & FIELD_ID),
    finish(world, job, field) {
        workSoil(world, field, job.tool.category);
        job.sown = field.sown;
    },
};

/** Move the work on the soil along: called after each stretch of driving. */
export function tillStep(world: World, seconds = 0): void {
    const state = world.resource(Tilling);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept.
        state.terrainVersion = terrain.version;
        shelveJobs(world, state.jobs);
        for (const { field } of [...state.waiting]) cancelTilling(world, field);
        state.jobs = [];
    }
    if (state.waiting.length) dispatch(world);
    state.jobs = stepJobs(world, WORK, state.jobs, seconds);
}

export const TillagePlugin: Plugin = {
    name: "Tillage",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(tillStep);
        world.resource(TakingUp).push((w) => takeUpJobs(w, WORK, w.resource(Tilling).jobs));
    },
};
