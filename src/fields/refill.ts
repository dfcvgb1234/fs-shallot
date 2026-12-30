import type { World } from "@dylanebert/shallot";
import { backUpTo, DockUsers, type DockUser, reachDock, setOff, travel } from "../haul/trips";
import { type Dock, Structures } from "../structures";
import type { Waypoint } from "../vehicles";
import { type Field, Fields } from ".";
import { approachField, type Departure, LANE_OVERLAP, leaving } from "./field-work";
import { type Point2, pointInPolygon } from "./geometry";
import type { TractorJob, TractorWork, WorkTool } from "./tractor-work";

/**
 * Filling up tools that use something as they work, such as seed. A tool that is empty before its field goes by a dock
 * first; one that runs out in a lane folds, fills up and comes back to where it stopped. While there is nothing to
 * fill it with, it stands at the field's edge, or stays in its bay, until there is.
 */

/** How full a tool is, in liters or whatever it is measured in. */
export interface Tank {
    level: number;
    readonly capacity: number;
}

/** What a kind of field work takes along and uses up. Leave it out of a `TractorWork` that needs nothing. */
export interface Supply<T extends WorkTool = WorkTool> {
    /** the tool's own tank, as full as it is with what the job uses; its level is written to */
    tank(tool: T, job: TractorJob<T>, world: World): Tank;
    /** how much goes on a m². With 0 nothing is ever fetched */
    used(world: World, job: TractorJob<T>, field: Field): number;
    /** the best place to fill up now, with some of it there, or null */
    find(world: World, job: TractorJob<T>): Dock | null;
    /** Take up to `amount` out of the store at the dock (or pay for it). Returns how much there was. */
    take(world: World, dock: Dock, job: TractorJob<T>, amount: number): number;
    /** why it can't be filled anywhere, for the player: "There is no wheat seed on the farm: buy some at the seed silo" */
    none(world: World, job: TractorJob<T>): string;
    /** how much goes in a second; by default it is full in 25 */
    rate?: number;
    /** whether to take no more than the rest of the job needs, so little is left over */
    onlyNeeded?: boolean;
}

/** A job's trip to fill up. */
export interface Refill extends DockUser {
    field: number;
    step: "stopping" | "looking" | "driving" | "filling" | "waiting";
    /** where it sets out from: its own bay, in the open, or backed up to a dock */
    at: "bay" | "open" | "dock";
    /** the dock it was last at, to drive clear of */
    left: Dock | null;
    /** why it waits, for the player */
    note: string | null;
}

/** Every trip to fill up. */
const Refills = { create: () => ({ list: new Set<Refill>(), listed: false }) };

/** Share of its tank below which a tool is filled before it starts a field that needs more. */
const LOW = 0.1;
const FILL_SECONDS = 25;
/** Meters before it runs out that it stops, besides the way it brakes. */
const SPARE = 1.5;

/** Why a machine for a field waits to be filled up, or null. */
export function refillProblem(world: World, field: number): string | null {
    for (const refill of world.resource(Refills).list) if (refill.field === field && refill.note) return refill.note;
    return null;
}

/** The m² a job has left, a little more rather than less. */
function areaLeft({ lanes, resumeAt, cutter, workFrom, workTo, vehicle, lane, along }: TractorJob): number {
    const begun = workTo > 0 ? Math.max(0, Math.floor((vehicle.target - workFrom) / 2)) : 0;
    let meters = 0;
    for (const { start, end } of lanes.slice(begun)) meters += Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (workTo > 0 ? lane === workFrom + 2 * begun + 1 : resumeAt !== null) meters -= Math.max(0, workTo > 0 ? along : resumeAt!);
    return meters * cutter.workWidth * (lanes.length - begun > 1 ? LANE_OVERLAP : 1);
}

/** Whether a job has to fill up before it goes to its field. */
export function isLow<T extends WorkTool>(world: World, { supply }: TractorWork<T>, job: TractorJob<T>, field: Field): boolean {
    if (!supply) return false;
    const { level, capacity } = supply.tank(job.tool, job, world);
    return level < Math.min(areaLeft(job) * supply.used(world, job, field), capacity * LOW);
}

/** Send a job to fill up before anything else, from its bay or from where it is. */
export function beginRefill(world: World, job: TractorJob, at: "bay" | "open"): void {
    job.stage = "refilling";
    job.refill = { field: job.field, dock: null, docked: false, step: "looking", at, left: null, note: null };
    job.vehicle.onMove = null;
    list(world, job.refill);
}

/** Have others hear of a trip, so that they leave its dock alone: of a new one, and of one in a saved farm. */
export function list(world: World, refill: Refill): void {
    const refills = world.resource(Refills);
    refills.list.add(refill);
    if (refills.listed) return;
    refills.listed = true;
    world.resource(DockUsers).push(() => [...refills.list]);
}

/** Forget a job's trip: it goes on, or home. */
export function endRefill(world: World, job: TractorJob): void {
    if (job.refill) world.resource(Refills).list.delete(job.refill);
    job.refill = null;
}

/** Use up what goes on the ground a tool has just worked, and have it stop when it is about to run out. */
export function useSupply<T extends WorkTool>(world: World, { supply }: TractorWork<T>, job: TractorJob<T>, field: Field, area: number): void {
    if (!supply) return;
    const { vehicle, tool, cutter } = job;
    const used = supply.used(world, job, field);
    const tank = supply.tank(tool, job, world);
    // What it is short of is made up for when it is filled.
    job.lack += area * used;
    const out = Math.min(tank.level, job.lack);
    tank.level -= out;
    job.lack -= out;
    const reach = (vehicle.speed * vehicle.speed) / (2 * vehicle.braking) + SPARE;
    const stop = used * cutter.workWidth * reach;
    // It isn't worth leaving for the last few meters of the field.
    if (job.refill || tank.level >= stop || areaLeft(job) * used <= tank.level + stop) return;
    job.refill = { field: job.field, dock: null, docked: false, step: "stopping", at: "open", left: null, note: null };
    list(world, job.refill);
    vehicle.holding = true;
}

/** Leave a job the lanes that aren't worked yet, the first of them from where its tool has come to a stop. */
function cutLanes(job: TractorJob): void {
    const { vehicle, tool, workFrom } = job;
    const i = vehicle.target;
    const begun = Math.floor((i - workFrom) / 2);
    const lanes = job.lanes.slice(begun);
    job.resumeAt = null;
    if (vehicle.path[i]!.working && job.lane === i) {
        const { start, end } = lanes[0]!;
        const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
        const [dx, dz] = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
        const along = (x: number, z: number) => (x - start[0]) * dx + (z - start[1]) * dz;
        const behind = along(...vehicle.position) - along(...tool.toWorld(0, tool.toolAt));
        // The tool comes down where it was lifted, with a meter to spare to get there.
        const from = Math.max(0, job.along - Math.max(0, behind) - 1);
        lanes[0] = { ...lanes[0]!, start: [start[0] + dx * from, start[1] + dz * from] };
        job.resumeAt = job.along - from;
    }
    job.lanes = lanes;
    job.begun = true;
    job.workFrom = job.workTo = job.total = job.worked = 0;
}

/** How a job sets out from where it stood for its refill. */
export function refillDeparture({ vehicle, berth, refill }: TractorJob): Departure {
    if (refill?.at === "bay") return leaving(vehicle, berth);
    if (refill?.at !== "dock" || !refill.left) return { from: vehicle.position, exit: [] };
    const from = refill.left.apron(vehicle.length, vehicle.towed);
    return { from, exit: [{ x: from[0], z: from[1], why: `Leave the ${refill.left.label.toLowerCase()}` }] };
}

/** Move a job's trip to fill up along. Returns whether it is done, and the machine can set out for its field. */
export function stepRefill<T extends WorkTool>(world: World, work: TractorWork<T>, job: TractorJob<T>, field: Field, seconds: number): boolean {
    const { vehicle, tool } = job;
    const refill = job.refill!;
    const supply = work.supply!;
    if (refill.step === "stopping") {
        if (vehicle.speed > 0) return false;
        if (job.stage === "working") {
            cutLanes(job);
            job.stage = "refilling";
            vehicle.onMove = null;
            tool.unfold = false;
            vehicle.path = [];
            vehicle.target = 0;
        }
        if (!tool.ready) return false;
        vehicle.holding = false;
        refill.step = "looking";
    }
    const tank = supply.tank(tool, job, world);
    const need = areaLeft(job) * supply.used(world, job, field) + job.lack;
    const full = supply.onlyNeeded ? Math.min(tank.capacity, need) : tank.capacity;
    if (refill.dock && !world.resource(Structures).list.includes(refill.dock)) {
        // It was pulled down: look for another.
        refill.dock = null;
        refill.docked = false;
        refill.step = "looking";
        // Unless it stands there already, it stops on its way.
        if (vehicle.moving) vehicle.drive([]);
    }
    if (refill.step === "driving") {
        reachDock(world, refill, vehicle);
        if (!refill.docked || vehicle.moving) return false;
        refill.step = "filling";
        refill.at = "dock";
        refill.left = refill.dock;
        vehicle.task = `Filling up at the ${refill.dock!.label.toLowerCase()}`;
    }
    if (refill.step === "filling") {
        // What it came short of on the field goes first.
        const got = supply.take(world, refill.dock!, job, Math.min(Math.max(0, full - tank.level) + job.lack, (supply.rate ?? tank.capacity / FILL_SECONDS) * seconds));
        const owed = Math.min(got, job.lack);
        job.lack -= owed;
        tank.level += got - owed;
        if (tank.level >= full - 1e-6) return true;
        if (got > 0 || seconds <= 0) return false;
        // The store is empty. It goes with what it has, or looks elsewhere.
        refill.dock = null;
        refill.docked = false;
        refill.step = "looking";
        if (tank.level >= Math.min(need, tank.capacity * LOW)) return true;
    }
    if (vehicle.moving) return false;
    const dock = supply.find(world, job);
    if (dock) {
        refill.note = null;
        refill.dock = dock;
        refill.step = "driving";
        vehicle.task = `Going to fill up at the ${dock.label.toLowerCase()}`;
        backUpTo(world, vehicle, refillDeparture(job).exit, dock);
        refill.at = "open";
        world.resource(Fields).version++;
        return false;
    }
    if (refill.step === "looking") {
        refill.step = "waiting";
        vehicle.task = "Waiting to be filled up";
        waitAside(world, job, field);
    }
    refill.note = supply.none(world, job);
    return false;
}

/** Have a machine that can't be filled up stand out of the way: in its bay if it is there yet, else at the edge of its field. */
function waitAside(world: World, job: TractorJob, field: Field): void {
    const { vehicle } = job;
    const refill = job.refill!;
    if (refill.at === "bay") return;
    const { exit, from } = refillDeparture(job);
    refill.at = "open";
    if (!exit.length && !pointInPolygon(...vehicle.position, field.points)) return;
    const { entry } = approachField(world, field, vehicle, from);
    setOff(world, vehicle, exit.length ? travel(world, vehicle, exit, entry, `Wait at ${field.name}`) : [{ x: entry[0], z: entry[1], why: `Wait at ${field.name}` } satisfies Waypoint]);
}
