import type { World } from "@dylanebert/shallot";
import { berthOf, canTurnBack, fetchImplement, findRig, isIdle, nearest, returnImplement, shelve, unhitch } from "../hitching";
import { parkVehicle } from "../structures";
import { type FieldTool, Implement, SelfPropelledSprayer, type Tractor, type Vehicle, Vehicles } from "../vehicles";
import { driverStays, freeDrivers } from "../workers";
import { type Field, Fields } from ".";
import { type Machine, setOutOn, type Share } from "./crew";
import { type Cutter, type Departure, leaving, markSwath, wayHome } from "./field-work";
import { center, type Point2 } from "./geometry";

/**
 * What sowing, working the soil, baling and looking after a crop share: a tractor fetches a tool from its bay, pulls it over a field or its share
 * of one in lanes, and brings it back before it parks, unless another field is waiting for the same. One that folds
 * is unfolded where it enters the field, and folded again before it leaves. A tool that drives itself is its own
 * tractor: it has nothing to fetch, and goes straight to its own bay.
 */

/** Meters along the ground a tool works at once. */
const BITE = 1;

/** What does the work: behind a tractor, or on wheels of its own. */
export type WorkTool = FieldTool | SelfPropelledSprayer;

export interface TractorJob<T extends WorkTool = WorkTool> extends Share {
    /** what drives: the tool itself when it needs no tractor */
    vehicle: Tractor | SelfPropelledSprayer;
    tool: T;
    /** Field.sown when it was sent out */
    sown: number;
    /** the lane it is in, and how far along it is worked */
    lane: number;
    along: number;
    /** whether its lanes are behind it, or no longer wanted */
    cleared: boolean;
}

/** What a kind of field work does differently. */
export interface TractorWork<T extends WorkTool> {
    /** in a lane, e.g. "Sow" */
    verb(tool: T): string;
    /** what the machines say they do, e.g. "Sowing Field 1" */
    task(tool: T, field: Field): string;
    /** what becomes of a cell the tool passes over, if anything */
    mark?(world: World, tool: T): (value: number, x: number, z: number) => number;
    /** meters across that it marks in a lane, when that isn't the tool's width */
    width?: number;
    /** called as it drives a lane, with the m² it has just marked */
    passed?(world: World, job: TractorJob<T>, field: Field, marked: number): void;
    /** called once a job's lanes are all worked */
    finish?(world: World, job: TractorJob<T>, field: Field): void;
}

/** A tractor and a tool to work with, and the job they are on their way home from, if any. */
export interface TractorRig<T extends WorkTool> extends Machine {
    vehicle: Tractor | SelfPropelledSprayer;
    tool: T;
    last: TractorJob<T> | null;
}

/** Whether a tractor is bringing its tool back, its field done with, and can still go on to another field with it. */
export const canGoOn = (world: World, job: TractorJob): boolean => job.stage === "working" && job.cleared && canTurnBack(job.vehicle) && driverStays(world, job.vehicle);

/** A tractor with its tool on, or to fetch it. */
const hitched = ({ vehicle, tool }: Pick<TractorJob, "vehicle" | "tool">) => (vehicle instanceof SelfPropelledSprayer ? null : { tractor: vehicle, implement: tool as FieldTool });

/**
 * The free tractor nearest a field, with the widest tool of a kind it can pull, or one that drives itself if that is
 * as wide. Null when there is none.
 */
export function pickTractor<T extends WorkTool>(world: World, field: Field, jobs: readonly TractorJob<T>[], match: (vehicle: Vehicle) => vehicle is T): TractorRig<T> | null {
    const middle = center(field.points);
    // One that is bringing such a tool back anyway goes straight on.
    const passing = jobs.filter((job) => match(job.tool) && canGoOn(world, job));
    const near = nearest(passing.map((job) => job.vehicle), middle);
    const last = passing.find((job) => job.vehicle === near) ?? null;
    const towed = last ? null : findRig<FieldTool>(world, middle, (v): v is FieldTool => v instanceof Implement && match(v), ({ toolWidth }) => toolWidth);
    const own = last || freeDrivers(world) <= 0 ? [] : world.resource(Vehicles).list.filter((v): v is SelfPropelledSprayer => v instanceof SelfPropelledSprayer && isIdle(v) && match(v));
    const widest = Math.max(0, ...own.map((v) => v.toolWidth));
    const self = nearest(own.filter((v) => v.toolWidth === widest), middle);
    const alone = self !== null && (!towed || self.toolWidth >= towed.implement.toolWidth);
    const vehicle = last?.vehicle ?? (alone ? self : towed?.tractor);
    if (!vehicle) return null;
    const tool = last?.tool ?? ((alone ? self : towed!.implement) as WorkTool as T);
    const cutter = { workWidth: tool.toolWidth, reach: BITE - 2 * tool.toolAt };
    if (vehicle instanceof SelfPropelledSprayer) {
        const berth = berthOf(world, vehicle)!;
        return { vehicle, tool, last, cutter, berth, fetching: false, from: last ? vehicle.position : leaving(vehicle, berth).from };
    }
    const implement = tool as FieldTool;
    const berth = berthOf(world, tool, vehicle)!;
    return {
        vehicle,
        tool,
        last,
        cutter: { ...cutter, reach: cutter.reach + 2 * vehicle.reachTo(implement) },
        berth,
        fetching: !last,
        from: last ? vehicle.position : leaving(vehicle, berth, vehicle.towedWith(implement)).from,
    };
}

/** Give a tractor its share of a field and send it off, for the tool first if it hasn't one on. Returns the jobs there are then. */
export function sendTractor<T extends WorkTool>(world: World, work: TractorWork<T>, jobs: readonly TractorJob<T>[], field: Field, { vehicle, tool, last }: TractorRig<T>, share: Share): TractorJob<T>[] {
    const job: TractorJob<T> = { ...share, vehicle, tool, sown: field.sown, lane: -1, along: 0, cleared: false };
    const rig = hitched(job);
    if (last || !rig) {
        tool.task = work.task(tool, field);
        vehicle.engaged = true;
        setOut(world, work, job, field, last ? { from: vehicle.position, exit: [] } : leaving(vehicle, job.berth));
    } else fetchImplement(world, rig, work.task(tool, field));
    return [...jobs.filter((other) => other !== last), job];
}

/** Drive to the field with the tool on, work the job's share of it, and back to where the tool is kept. */
function setOut<T extends WorkTool>(world: World, work: TractorWork<T>, job: TractorJob<T>, field: Field, departure: Departure): void {
    const { vehicle, tool } = job;
    setOutOn(world, field, job, work.verb(tool), departure);
    vehicle.task = work.task(tool, field);
    vehicle.onMove = (from, to) => workBehind(world, work, job, from, to);
    if (tool.folds) vehicle.stopAt = job.workFrom;
}

/** Drive the lanes: the ground is worked along the middle of the lane, as far as the tool has come. */
function workBehind<T extends WorkTool>(world: World, work: TractorWork<T>, job: TractorJob<T>, from: Point2, to: Point2): void {
    const { vehicle: tractor, tool } = job;
    const i = tractor.target;
    if (i < job.workFrom || i >= job.workTo) return;
    job.worked += Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (!tractor.path[i]!.working || !work.mark) return;
    const [a, b] = [tractor.path[i - 1]!, tractor.path[i]!];
    const heading = Math.atan2(b.x - a.x, b.z - a.z);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const [x, z] = tool.toWorld(0, tool.toolAt);
    const reached = (x - a.x) * sin + (z - a.z) * cos;
    if (job.lane !== i) {
        job.lane = i;
        job.along = Math.min(0, reached);
    }
    if (reached <= job.along) return;
    const at = (along: number): Point2 => [a.x + sin * along, a.z + cos * along];
    const cutter: Cutter = { workWidth: work.width ?? tool.toolWidth, reach: BITE };
    const field = world.resource(Fields).list.find((f) => f.id === job.field);
    const marked = markSwath(world, job.field, at(job.along), at(reached), heading, cutter, work.mark(world, tool), field?.soil === "unbroken" ? field.points : undefined);
    job.along = reached;
    if (field?.sown === job.sown) work.passed?.(world, job, field, marked);
}

/** Have the tool's wings out on the field and folded elsewhere, with the tractor standing while they move. */
function foldWings({ vehicle: tractor, tool, stage, workFrom, workTo }: TractorJob): void {
    if (stage !== "working" || !tool.folds) return;
    tool.unfold = tractor.target >= workFrom && tractor.target < workTo;
    tractor.holding = !tool.ready;
    if (tool.unfold) tractor.stopAt = workTo;
}

/** Send a machine that drives itself back to its bay from where it is. */
function goHome(world: World, { vehicle, berth }: TractorJob): void {
    vehicle.task = "Returning to its space";
    vehicle.onMove = null;
    vehicle.drive(wayHome(world, vehicle, vehicle.position, berth));
}

/** Put the machines of every job in their bays at once. */
export function shelveJobs(world: World, jobs: readonly TractorJob[]): void {
    for (const job of jobs) {
        const rig = hitched(job);
        if (rig) shelve(world, rig);
        else parkVehicle(world, job.vehicle);
    }
}

/** Move jobs along: called after each stretch of driving. Returns those that go on. */
export function stepJobs<T extends WorkTool>(world: World, work: TractorWork<T>, jobs: TractorJob<T>[]): TractorJob<T>[] {
    const fields = world.resource(Fields);
    for (const job of jobs) {
        const { vehicle: tractor } = job;
        const rig = hitched(job);
        const field = fields.list.find((f) => f.id === job.field);
        const wanted = field?.sown === job.sown;
        if (job.stage === "working" && job.workTo > 0 && !job.cleared) {
            if (!wanted) {
                // The field was cleared or deleted: bring the tool back.
                job.cleared = true;
                job.workFrom = job.workTo = 0;
                if (rig) returnImplement(world, rig, { from: tractor.position, exit: [] });
                else goHome(world, job);
            } else if (tractor.target >= job.workTo) {
                job.cleared = true;
                work.finish?.(world, job, field!);
            }
        }
        foldWings(job);
        if (tractor.moving) continue;
        if (rig && job.stage === "fetching") {
            rig.tractor.couple(rig.implement);
            job.stage = "working";
            if (wanted) setOut(world, work, job, field!, leaving(tractor, job.berth));
        } else if (rig && job.stage === "working") {
            job.stage = "parking";
            unhitch(world, rig);
        } else parkVehicle(world, tractor);
        fields.version++;
    }
    return jobs.filter((job) => job.vehicle.task !== null);
}
