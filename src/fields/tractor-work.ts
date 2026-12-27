import type { World } from "@dylanebert/shallot";
import { berthOf, canTurnBack, fetchImplement, type Rig, returnImplement, shelve, unhitch } from "../hitching";
import { parkVehicle } from "../structures";
import type { Implement, Tractor } from "../vehicles";
import { type Field, Fields } from ".";
import { type Cutter, type Departure, type FieldTrip, leaving, markSwath, planFieldTrip } from "./field-work";
import type { Point2 } from "./geometry";

/**
 * What sowing and working the soil share: a tractor fetches an implement from its bay, pulls it over a field in
 * lanes, and brings it back before it parks, unless another field is waiting for the same.
 */

/** Meters along the ground an implement works at once. */
const BITE = 1;

export interface FieldJob<I extends Implement = Implement> {
    tractor: Tractor;
    implement: I;
    field: number;
    /** Field.sown when it was sent out */
    sown: number;
    /** "working" is the trip to the field, over it and back with the implement; then the tractor parks */
    stage: "fetching" | "working" | "parking";
    trip: FieldTrip | null;
    /** meters of field work done */
    worked: number;
    /** the lane it is in, and how far along it is worked */
    lane: number;
    along: number;
    /** whether the last lane is behind it */
    cleared: boolean;
}

/** What a kind of field work does differently. */
export interface FieldWork<J extends FieldJob> {
    /** in a lane, e.g. "Sow" */
    verb(job: J): string;
    /** what the machines say they do, e.g. "Sowing Field 1" */
    task(job: J, field: Field): string;
    /** meters worked across */
    width(job: J): number;
    /** what becomes of a cell the implement passes over */
    mark(world: World, job: J): (value: number, x: number, z: number) => number;
    /** called when it sets out for a field with the implement on */
    setOut?(job: J, trip: FieldTrip): void;
    /** called once the whole field is worked */
    finish?(world: World, job: J, field: Field): void;
}

export type JobStatus = { state: "fetching" | "travelling" | "working" | "returning"; progress: number };

export function jobStatus(job: FieldJob): JobStatus {
    if (job.stage === "fetching") return { state: "fetching", progress: 0 };
    if (job.stage === "parking" || !job.trip || job.tractor.target >= job.trip.workTo) return { state: "returning", progress: 1 };
    const progress = Math.min(1, job.worked / Math.max(1, job.trip.total));
    return { state: job.tractor.target < job.trip.workFrom ? "travelling" : "working", progress };
}

/** Whether a tractor is bringing its implement back, its field done with, and can still go on to another field with it. */
export const canGoOn = (job: FieldJob): boolean =>
    job.stage === "working" && (!job.trip || job.cleared) && !job.tractor.holding && canTurnBack(job.tractor);

const freshOn = (field: Field) => ({ field: field.id, sown: field.sown, trip: null, worked: 0, lane: -1, along: 0, cleared: false });

/** A job for a parked tractor, which goes to fetch the implement. */
export function startJob<I extends Implement>(world: World, rig: Rig<I, Tractor>, field: Field, task: string): FieldJob<I> {
    fetchImplement(world, rig, task);
    return { ...freshOn(field), tractor: rig.tractor, implement: rig.implement, stage: "fetching" };
}

/** Have a tractor that `canGoOn` do another field. */
export function goOn<J extends FieldJob>(world: World, work: FieldWork<J>, job: J, field: Field): void {
    Object.assign(job, freshOn(field));
    job.implement.task = work.task(job, field);
    setOut(world, work, job, field, { from: job.tractor.position, exit: [] });
}

/** Drive to the field with the implement on, work it, and back to where that is kept. */
function setOut<J extends FieldJob>(world: World, work: FieldWork<J>, job: J, field: Field, departure: Departure): void {
    const { tractor, implement } = job;
    const cutter: Cutter = { workWidth: work.width(job), reach: 2 * tractor.reachTo(implement) + BITE };
    job.trip = planFieldTrip(world, field, tractor, cutter, berthOf(world, implement, tractor)!, work.verb(job), departure);
    tractor.task = work.task(job, field);
    tractor.onMove = (from, to) => workBehind(world, work, job, from, to);
    tractor.drive(job.trip.path);
    work.setOut?.(job, job.trip);
}

/** Drive the lanes: the ground is worked along the middle of the lane, as far as the implement has come. */
function workBehind<J extends FieldJob>(world: World, work: FieldWork<J>, job: J, from: Point2, to: Point2): void {
    const { tractor, implement, trip } = job;
    const i = tractor.target;
    if (!trip || i < trip.workFrom || i >= trip.workTo) return;
    job.worked += Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (!tractor.path[i]!.working) return;
    const [a, b] = [tractor.path[i - 1]!, tractor.path[i]!];
    const heading = Math.atan2(b.x - a.x, b.z - a.z);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const reached = (implement.position[0] - a.x) * sin + (implement.position[1] - a.z) * cos;
    if (job.lane !== i) {
        job.lane = i;
        job.along = Math.min(0, reached);
    }
    if (reached <= job.along) return;
    const at = (along: number): Point2 => [a.x + sin * along, a.z + cos * along];
    markSwath(world, job.field, at(job.along), at(reached), heading, { workWidth: work.width(job), reach: BITE }, work.mark(world, job));
    job.along = reached;
}

/** Put the machines of every job in their bays at once. */
export function shelveJobs(world: World, jobs: readonly FieldJob[]): void {
    for (const job of jobs) shelve(world, job);
}

/** Move jobs along: called after each stretch of driving. Returns those that go on. */
export function stepJobs<J extends FieldJob>(world: World, work: FieldWork<J>, jobs: J[]): J[] {
    const fields = world.resource(Fields);
    for (const job of jobs) {
        const { tractor, implement } = job;
        const field = fields.list.find((f) => f.id === job.field);
        const wanted = field?.sown === job.sown;
        if (job.stage === "working" && job.trip && !job.cleared) {
            if (!wanted) {
                // The field was cleared or deleted: bring the implement back.
                job.trip = null;
                returnImplement(world, job, { from: tractor.position, exit: [] });
            } else if (tractor.target >= job.trip.workTo) {
                job.cleared = true;
                work.finish?.(world, job, field!);
            }
        }
        if (tractor.moving) continue;
        if (job.stage === "fetching") {
            tractor.couple(implement);
            job.stage = "working";
            const departure = leaving(tractor, berthOf(world, implement, tractor)!);
            if (wanted) setOut(world, work, job, field!, departure);
        } else if (job.stage === "working") {
            job.stage = "parking";
            job.trip = null;
            unhitch(world, job);
        } else parkVehicle(world, tractor);
        fields.version++;
    }
    return jobs.filter((job) => job.tractor.task !== null);
}
