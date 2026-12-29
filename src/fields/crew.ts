import type { World } from "@dylanebert/shallot";
import type { Vehicle } from "../vehicles";
import { type Berth, type Cutter, type Departure, LANE_OVERLAP, type Lane, laneMeters, lanesFor, pathLength, planFieldTrip, type Strip, wayHome } from "./field-work";
import type { Point2 } from "./geometry";
import type { WagonStand } from "./wagon-stand";
import type { Field } from ".";

/**
 * Several machines on one field. Each has a share: a strip of lanes beside the others'. One that joins in takes the
 * last lanes of the machine with the most left to do, which goes on as it was and is only done sooner.
 *
 * Any kind of field work can be shared: its jobs extend `Share`, start with `wholeField` and `joinField`, set off
 * with `setOutOn`, and it adds itself to `FieldWorks` for the field's card and the rotations to send help with.
 */

/** A machine's part of the work on a field. */
export interface Share {
    /** id of the field */
    field: number;
    /** what drives */
    vehicle: Vehicle;
    cutter: Cutter;
    /** where it goes when its lanes are done: a bay, or the wagon that it left at the field */
    berth: Berth | WagonStand;
    lanes: Lane[];
    /** whether it joined others, rather than beginning the field */
    joined: boolean;
    /** "fetching" what it works with, "working" is the trip to the field, over it and back; then it parks. "refilling" is a trip to fill its tool up, before the field or in between */
    stage: "fetching" | "refilling" | "working" | "parking";
    /** whether it has worked some of the field and left it to fill up */
    begun?: boolean;
    /** path index of the first waypoint on the field, and the one after its last lane; both 0 before it sets out */
    workFrom: number;
    workTo: number;
    /** meters of field work, and how much of it is done */
    total: number;
    worked: number;
    /** m² to work on the whole field, by everyone */
    whole: number;
}

/** A machine that could work on a field: what drives, where it brings what it works with, and where it sets out from. */
export interface Machine {
    vehicle: Vehicle;
    cutter: Cutter;
    berth: Berth;
    /** what it has to fetch before it sets out from there */
    fetching: boolean;
    from: Point2;
    /** seconds it is busy at the field before it begins */
    settingUp?: number;
}

export type ShareState = "fetching" | "travelling" | "working" | "waiting" | "returning";

/** What a machine is doing, by how far along it is. Whether it stands "waiting" for others is for its own kind of work to say. */
export function shareState({ stage, begun, vehicle, workFrom, workTo }: Share): ShareState {
    if (stage === "fetching") return "fetching";
    if (stage === "refilling") return begun ? "working" : "travelling";
    if (stage === "parking") return "returning";
    if (vehicle.target >= workTo) return "returning";
    return vehicle.target < workFrom ? "travelling" : "working";
}

/** Whether a share has lanes that are not finished. */
export const unfinished = (share: Share): boolean => share.stage === "fetching" || share.stage === "refilling" || (share.stage === "working" && share.vehicle.target < share.workTo);

/** What a crew is doing, by what is furthest on in the work, and how much of the field is done. Null without a crew. */
export function crewStatus<S extends Share>(crew: readonly S[], stateOf: (share: S) => ShareState = shareState): { state: ShareState; progress: number } | null {
    if (!crew.length) return null;
    const states = new Set(crew.map(stateOf));
    const state = (["working", "waiting", "travelling", "fetching", "returning"] as const).find((s) => states.has(s))!;
    const whole = Math.max(...crew.map((share) => share.whole));
    const left = crew.reduce((sum, share) => sum + (unfinished(share) ? metersLeft(share) * share.cutter.workWidth : 0), 0);
    return { state, progress: whole > 0 ? Math.max(0, Math.min(1, 1 - left / whole)) : 1 };
}

const metersLeft = ({ lanes, workTo, total, worked }: Share) => Math.max(0, (workTo ? total : laneMeters(lanes)) - worked);
const apart = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Seconds until a machine that has work left gets to it, at a guess. */
function arrival({ stage, vehicle, berth, lanes, workFrom }: Share): number {
    const ahead = pathLength(vehicle.position, vehicle.path.slice(vehicle.target, stage === "working" ? Math.max(vehicle.target, workFrom) : undefined));
    const end = vehicle.path[vehicle.path.length - 1];
    const from = stage === "fetching" ? ("wagon" in berth ? berth.at : berth.parking.bayPose(berth.bay).at) : ([end?.x ?? vehicle.position[0], end?.z ?? vehicle.position[1]] as Point2);
    const after = stage === "working" ? 0 : apart(from, lanes[0]!.start);
    return (ahead + after) / vehicle.topSpeed;
}

/** Seconds until a share is done, at a guess: driving alone, without stops to be emptied. */
const timeLeft = (share: Share) => arrival(share) + metersLeft(share) / share.vehicle.workingSpeed;

/** Seconds until a crew is done with its field, at a guess. */
export const crewTimeLeft = (crew: readonly Share[]): number => Math.max(0, ...crew.filter(unfinished).map(timeLeft));

/** Where to divide a share: how many of its lanes stay, and the strip that goes to another machine. */
interface Split {
    share: Share;
    keep: number;
    strip: Strip;
}

/**
 * How a machine could join a crew so that it and the one it helps are done at about the same time, or null when
 * that would not have the share done more than `saving` seconds sooner. The busiest are helped first. Lanes that
 * were begun stay with the machine in them.
 */
export function findSplit(crew: readonly Share[], { vehicle, cutter, fetching, from, settingUp = 0 }: Machine, saving = 0): Split | null {
    const busiest = crew.filter(unfinished).map((share) => ({ share, time: timeLeft(share) }));
    busiest.sort((a, b) => b.time - a.time);
    for (const { share, time } of busiest) {
        const { lanes } = share;
        const begun = share.stage === "working" ? Math.max(0, Math.floor((share.vehicle.target - share.workFrom) / 2)) : 0;
        let best: { keep: number; time: number } | null = null;
        let given = 0;
        for (let keep = lanes.length - 1; keep > begun; keep--) {
            const { start: at, end } = lanes[keep]!;
            const after = lanes[keep + 1];
            given += apart(at, end) + (after ? apart(end, after.start) : 0);
            const start = (fetching ? apart(vehicle.position, from) : 0) + apart(from, lanes[keep]!.start);
            const theirs = settingUp + start / vehicle.topSpeed + (given * share.cutter.workWidth) / cutter.workWidth / vehicle.workingSpeed;
            const until = Math.max(theirs, time - given / share.vehicle.workingSpeed);
            if (!best || until < best.time) best = { keep, time: until };
        }
        if (!best || time - best.time <= saving) continue;
        const last = lanes[lanes.length - 1]!.across;
        const side = Math.sign(last - lanes[0]!.across);
        // Lanes lie half of this from the edges of what they cover.
        const half = (share.cutter.workWidth * LANE_OVERLAP) / 2;
        return { share, keep: best.keep, strip: { from: lanes[best.keep - 1]!.across + side * half, to: last + side * half } };
    }
    return null;
}

function shareOf(field: Field, { vehicle, cutter, berth }: Machine, lanes: Lane[], whole?: number): Share {
    return {
        field: field.id,
        vehicle,
        cutter,
        berth,
        lanes,
        joined: whole !== undefined,
        stage: "fetching",
        workFrom: 0,
        workTo: 0,
        total: 0,
        worked: 0,
        whole: whole ?? laneMeters(lanes) * cutter.workWidth,
    };
}

/** The share of a machine that begins a field: all of it, in lanes that cover it unless it has `lanes` of its own. */
export function wholeField(world: World, field: Field, machine: Machine, lanes?: Lane[]): Share {
    return shareOf(field, machine, lanes ?? lanesFor(world, field, machine.vehicle, machine.cutter, machine.from));
}

/** Have a machine join a crew, taking over lanes nobody has begun. Null, with nothing changed, when it isn't worth it (see `findSplit`). */
export function joinField(world: World, field: Field, crew: readonly Share[], machine: Machine, saving = 0): Share | null {
    const split = findSplit(crew, machine, saving);
    if (!split) return null;
    const { share, keep, strip } = split;
    giveUp(world, share, keep);
    return shareOf(field, machine, lanesFor(world, field, machine.vehicle, machine.cutter, machine.from, strip), share.whole);
}

/** Leave a machine the first `keep` of its lanes. It drives on as it was, and home after the last of them. */
function giveUp(world: World, share: Share, keep: number): void {
    const { vehicle, lanes, berth } = share;
    share.total -= share.workTo ? laneMeters(lanes) - laneMeters(lanes.slice(0, keep)) : 0;
    share.lanes = lanes.slice(0, keep);
    // It plans its way when it sets out.
    if (!share.workTo) return;
    // A stop at the end of its work comes sooner with it.
    const stops = vehicle.stopAt === share.workTo;
    share.workTo = share.workFrom + 2 * keep;
    vehicle.reroute(share.workTo - 1, wayHome(world, vehicle, share.lanes[keep - 1]!.end, berth));
    if (stops) vehicle.stopAt = share.workTo;
    for (const point of vehicle.path.slice(share.workFrom, share.workTo)) point.why = point.why?.replace(/ of \d+$/, ` of ${keep}`);
}

/** Send a machine that has all it needs over its share of the field and back to its berth. `verb` says what it does in a lane. */
export function setOutOn(world: World, field: Field, share: Share, verb: string, departure: Departure): void {
    const { path, workFrom, workTo, total } = planFieldTrip(world, field, share.vehicle, share.lanes, share.berth, verb, departure, share.joined || share.begun);
    Object.assign(share, { stage: "working", workFrom, workTo, total });
    share.vehicle.drive(path);
}

/** One kind of field work, for what sends help to it. */
export interface FieldWork {
    /** what does it: "combine", "tractor and drill" */
    machine: string;
    /** the machines at work on a field, or on their way to it */
    crew(world: World, field: number): readonly Share[];
    /** why no other machine can join them, or null */
    helpProblem(world: World, field: number): string | null;
    /** Have the nearest free machine join them, if that saves more than `saving` seconds. Returns whether one does. */
    sendHelp(world: World, field: number, saving?: number): boolean;
    /** whether a machine is free that nothing else waits for */
    spare(world: World): boolean;
}

/** Every kind of field work that machines can share. */
export const FieldWorks = { create: () => [] as FieldWork[] };

/** Why a machine that is free can't help. */
export const TOO_LITTLE = "Too little is left for another machine to help with";
