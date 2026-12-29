import type { World } from "@dylanebert/shallot";
import { closestOnSegment, Roads, route } from "../roads";
import { avoidBuildings, Structures, type Parking } from "../structures";
import { FIELD_ID, Ground, PAGE } from "../terrain";
import type { Vehicle, Waypoint } from "../vehicles";
import { center, type Point2, pointInPolygon } from "./geometry";
import { backToWagon, overField, type WagonStand } from "./wagon-stand";
import type { Field } from ".";

/** What harvesting, sowing and working the soil share: lanes over a field, the trip there and back, and marking the ground worked. */

/** Lanes overlap a little so no strip is left between passes. */
export const LANE_OVERLAP = 0.9;
/** How far past its outline a field is worked, so the ground cells its edge runs through all are. */
export const EDGE_MARGIN = 0.75;

/** Meters across a row of straw behind a combine. */
export const STRAW_WIDTH = 2;

/** Meters before its first lane that a machine sent to a strip of a field lines up with it. */
const LINE_UP = 4;

/** What lane planning needs to know about a machine that works a field. */
export interface Cutter {
    /** meters worked across in one pass */
    workWidth: number;
    /** meters along the ground it works at once, and that it needs beyond the field's ends */
    reach: number;
}

/** Directions over a field: `a` along its lanes, which are parallel to its longest edge, and `b` across them. */
interface Axes {
    a: Point2;
    b: Point2;
}

function axesOf(points: readonly Point2[]): Axes {
    let a: Point2 = [1, 0];
    let longest = 0;
    for (let i = 0; i < points.length; i++) {
        const p = points[i]!;
        const q = points[(i + 1) % points.length]!;
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (length > longest) {
            longest = length;
            a = [(q[0] - p[0]) / length, (q[1] - p[1]) / length];
        }
    }
    return { a, b: [-a[1], a[0]] };
}

const dot = (p: Point2, q: Point2) => p[0] * q[0] + p[1] * q[1];

/** Part of a field for one machine: from `from` to `to`, in meters across its lanes, worked in that order. `to` may be less. */
export interface Strip {
    from: number;
    to: number;
}

/** One pass over a field, from `start` to `end`. */
export interface Lane {
    start: Point2;
    end: Point2;
    /** where its middle is across the field, on the scale a Strip is measured in */
    across: number;
}

/** A lane that goes on `by` meters further at both ends, or stops short. */
export function resized(lane: Lane, by: number): Lane {
    const { start, end } = lane;
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
    const [x, z] = [((end[0] - start[0]) / length) * by, ((end[1] - start[1]) / length) * by];
    return { ...lane, start: [start[0] - x, start[1] - z], end: [end[0] + x, end[1] + z] };
}

/** The lanes to follow rows with, back and forth and side by side, starting at the end of them all that is nearest `start`. */
export function followRows(rows: readonly Lane[], start: Point2, reach: number): Lane[] {
    if (!rows.length) return [];
    const lanes = [...rows].sort((p, q) => p.across - q.across).map((lane) => resized(lane, reach / 2));
    const [first, last] = [lanes[0]!, lanes[lanes.length - 1]!];
    const far = (lane: Lane) => Math.min(...[lane.start, lane.end].map((p) => Math.hypot(p[0] - start[0], p[1] - start[1])));
    if (far(last) < far(first)) lanes.reverse();
    const { start: s, end: e } = lanes[0]!;
    const near = Math.hypot(s[0] - start[0], s[1] - start[1]) <= Math.hypot(e[0] - start[0], e[1] - start[1]);
    const way: Point2 = near ? [e[0] - s[0], e[1] - s[1]] : [s[0] - e[0], s[1] - e[1]];
    return lanes.map((lane, i) => {
        const along = dot([lane.end[0] - lane.start[0], lane.end[1] - lane.start[1]], way) > 0;
        return along === (i % 2 === 0) ? lane : { ...lane, start: lane.end, end: lane.start };
    });
}

/**
 * Back-and-forth lanes that cover a field, starting near `start`. Lanes run parallel to the field's longest
 * edge, spaced a little under one working width apart. Each lane spans the field's extent across its whole
 * strip, plus half the machine's reach at both ends so its footprint reaches the field's edges.
 * `margin` grows the covered area past the outline on every side, so nothing is left out along the edge.
 * With a `strip` they cover that part of the field alone, in its order.
 */
export function planLanes(points: readonly Point2[], start: Point2, cutter: Cutter, margin = 0, strip?: Strip): Lane[] {
    const width = cutter.workWidth * LANE_OVERLAP;
    const { a, b } = axesOf(points);
    const local = points.map((p) => [dot(p, a), dot(p, b)] as const);
    const vs = local.map((p) => p[1]);
    const vMin = strip ? Math.min(strip.from, strip.to) : Math.min(...vs) - margin;
    const vMax = strip ? Math.max(strip.from, strip.to) : Math.max(...vs) + margin;
    const span = vMax - vMin;
    const count = Math.max(1, Math.ceil(span / width));
    const step = count > 1 ? (span - width) / (count - 1) : 0;
    const half = Math.min(width, span) / 2;

    /** The polygon's extent along a for the strip v in [lo, hi]: inside vertices plus edge crossings. */
    const extent = (lo: number, hi: number): [number, number] | null => {
        let uMin = Infinity;
        let uMax = -Infinity;
        const take = (u: number) => {
            uMin = Math.min(uMin, u);
            uMax = Math.max(uMax, u);
        };
        for (let i = 0; i < local.length; i++) {
            const [u0, v0] = local[i]!;
            const [u1, v1] = local[(i + 1) % local.length]!;
            if (v0 >= lo && v0 <= hi) take(u0);
            for (const line of [lo, hi]) {
                if ((v0 - line) * (v1 - line) < 0) take(u0 + ((line - v0) / (v1 - v0)) * (u1 - u0));
            }
        }
        return uMin <= uMax ? [uMin, uMax] : null;
    };

    const startU = dot(start, a);
    const startV = dot(start, b);
    const middles: number[] = [];
    for (let i = 0; i < count; i++) middles.push(count > 1 ? vMin + half + i * step : (vMin + vMax) / 2);
    if (strip ? strip.to < strip.from : Math.abs(startV - vMax) < Math.abs(startV - vMin)) middles.reverse();

    const toWorld = (u: number, v: number): Point2 => [u * a[0] + v * b[0], u * a[1] + v * b[1]];
    const out: Lane[] = [];
    const reach = cutter.reach / 2;
    // The first lane runs away from the end nearer the start.
    let forward: boolean | null = null;
    for (const v of middles) {
        const range = extent(v - half - margin, v + half + margin);
        if (!range) continue;
        const [u0, u1] = [range[0] - margin - reach, range[1] + margin + reach];
        forward ??= Math.abs(startU - u0) <= Math.abs(startU - u1);
        out.push({ start: toWorld(forward ? u0 : u1, v), end: toWorld(forward ? u1 : u0, v), across: v });
        forward = !forward;
    }
    return out;
}

/** The waypoints of a field's lanes (see `planLanes`), after `start`. */
export function harvestPath(points: readonly Point2[], start: Point2, cutter: Cutter, margin = 0): Point2[] {
    return planLanes(points, start, cutter, margin).flatMap((lane) => [lane.start, lane.end]);
}

/** A random point on the outline, picked along its length. */
export function randomEdgePoint(points: readonly Point2[], random: () => number): Point2 {
    const lengths = points.map((p, i) => {
        const q = points[(i + 1) % points.length]!;
        return Math.hypot(q[0] - p[0], q[1] - p[1]);
    });
    let at = random() * lengths.reduce((a, b) => a + b, 0);
    for (let i = 0; i < points.length; i++) {
        const length = lengths[i]!;
        if (at <= length || i === points.length - 1) {
            const p = points[i]!;
            const q = points[(i + 1) % points.length]!;
            const t = length > 0 ? Math.min(1, at / length) : 0;
            return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        }
        at -= length;
    }
    return points[0]!;
}

/** The point on a field's outline nearest a point. */
export function nearestEdgePoint(points: readonly Point2[], to: Point2): Point2 {
    let best: Point2 = points[0]!;
    let bestDistance = Infinity;
    for (let i = 0; i < points.length; i++) {
        const [ax, az] = points[i]!;
        const [bx, bz] = points[(i + 1) % points.length]!;
        const near = closestOnSegment(to[0], to[1], { x: ax, z: az }, { x: bx, z: bz });
        if (near.distance < bestDistance) {
            bestDistance = near.distance;
            best = near.at;
        }
    }
    return best;
}

export function pathLength(from: Point2, path: readonly Waypoint[]): number {
    let total = 0;
    let [x, z] = from;
    for (const point of path) {
        total += Math.hypot(point.x - x, point.z - z);
        x = point.x;
        z = point.z;
    }
    return total;
}

/**
 * Mark the cells of field `id` under a machine's footprint, moving from a to b, with a new value each.
 * `mark` gets a cell's value and place, and gives back the same value to leave it. With `claim`, the outline of new
 * ground, the cells inside it become the field's, whatever they were. Returns the m² marked.
 */
export function markSwath(
    world: World,
    id: number,
    a: Point2,
    b: Point2,
    heading: number,
    cutter: Cutter,
    mark: (value: number, x: number, z: number) => number,
    claim?: readonly Point2[],
): number {
    const cover = world.resource(Ground).cover;
    const hx = Math.sin(heading);
    const hz = Math.cos(heading);
    const cx = (a[0] + b[0]) / 2;
    const cz = (a[1] + b[1]) / 2;
    const halfLength = cutter.reach / 2 + Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
    const halfWidth = cutter.workWidth / 2;
    const reach = Math.hypot(halfLength, halfWidth);
    const last = cover.size - 1;
    let marked = 0;
    const i0 = Math.max(0, cover.cell(cx - reach));
    const i1 = Math.min(last, cover.cell(cx + reach));
    const j0 = Math.max(0, cover.cell(cz - reach));
    const j1 = Math.min(last, cover.cell(cz + reach));
    for (let j = j0; j <= j1; j++) {
        const dz = cover.center(j) - cz;
        for (let i = i0; i <= i1; i++) {
            const dx = cover.center(i) - cx;
            if (Math.abs(dx * hx + dz * hz) > halfLength || Math.abs(dx * hz - dz * hx) > halfWidth) continue;
            const claimed = claim !== undefined && pointInPolygon(cover.center(i), cover.center(j), claim);
            const page = claimed ? cover.ensure(i >> 6, j >> 6) : cover.pageAt(i >> 6, j >> 6);
            if (!page) continue;
            const x = i & (PAGE - 1);
            const z = j & (PAGE - 1);
            const value = page.data[z * PAGE + x]!;
            const own = (value & FIELD_ID) === id;
            if (!own && !claimed) continue;
            const next = mark(own ? value : id, cover.center(i), cover.center(j));
            if (next === value) continue;
            page.data[z * PAGE + x] = next;
            cover.touch(page, x, z, x, z);
            marked++;
        }
    }
    return marked;
}

/** Where a machine is kept, and how far ahead of its bay's middle it stands. */
export interface Berth {
    parking: Parking;
    bay: number;
    forward?: number;
}

/** The way from a point back into a bay, or for a combine to the wagon it left at the field. */
export function wayHome(world: World, vehicle: Vehicle, from: Point2, berth: Berth | WagonStand): Waypoint[] {
    if ("wagon" in berth) return backToWagon(world, berth, from);
    const { parking, bay, forward } = berth;
    const { length, towed, topSpeed } = vehicle;
    return avoidBuildings(world.resource(Structures).list, from, [
        ...route(world.resource(Roads).graph, from, parking.apron(bay, length, towed), topSpeed, { preferRoads: true, arrive: `Reach the front of the ${parking.bayCount > 1 ? "barn" : "parking space"}` }),
        ...parking.enterBay(bay, length, towed, forward),
    ]);
}

export interface FieldTrip {
    path: Waypoint[];
    /** path index of the first waypoint on the field, and the one after the last lane; each lane is two waypoints */
    workFrom: number;
    workTo: number;
    /** meters of field work */
    total: number;
}

/** Where a trip to a field starts: a point to find the way from, and how to get there. */
export interface Departure {
    from: Point2;
    exit: Waypoint[];
}

/** Setting off from a bay. */
export function leaving(vehicle: Vehicle, { parking, bay }: Berth, towed = vehicle.towed): Departure {
    return { from: parking.apron(bay, vehicle.length, towed), exit: parking.leaveBay(bay, vehicle.length, towed) };
}

/** The way from a point to where the roads (when they are quicker) come closest to a field, and that place on its edge. */
export function approachField(world: World, field: Field, vehicle: Vehicle, from: Point2): { approach: Waypoint[]; entry: Point2 } {
    const approach = route(world.resource(Roads).graph, from, center(field.points), vehicle.topSpeed, {
        preferRoads: true,
        area: field.points,
        arrive: `Enter ${field.name}`,
    });
    const last = approach[approach.length - 1];
    return { approach, entry: last ? [last.x, last.z] : nearestEdgePoint(field.points, from) };
}

/** The point where a machine lines up with a lane, before it. */
function beforeLane({ start, end }: Lane): Point2 {
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
    const back = LINE_UP / length;
    return [start[0] - (end[0] - start[0]) * back, start[1] - (end[1] - start[1]) * back];
}

/** The way from a point to the first lane of a strip: round to its end, rather than through what stands beside it. */
function approachLane(world: World, field: Field, vehicle: Vehicle, from: Point2, lane: Lane): { approach: Waypoint[]; entry: Point2 } {
    const entry = beforeLane(lane);
    const approach = route(world.resource(Roads).graph, from, entry, vehicle.topSpeed, { preferRoads: true, arrive: `Reach its part of ${field.name}` });
    return { approach, entry };
}

/** The lanes for a machine that comes from `from`: over the whole field, or a strip of it. */
export function lanesFor(world: World, field: Field, vehicle: Vehicle, cutter: Cutter, from: Point2, strip?: Strip): Lane[] {
    const start = strip ? from : approachField(world, field, vehicle, from).entry;
    return planLanes(field.points, start, cutter, EDGE_MARGIN, strip);
}

/** Meters driven over lanes, the turns between them included. */
export function laneMeters(lanes: readonly Lane[]): number {
    let total = 0;
    for (const [i, { start, end }] of lanes.entries()) {
        const before = lanes[i - 1]?.end ?? start;
        total += Math.hypot(start[0] - before[0], start[1] - before[1]) + Math.hypot(end[0] - start[0], end[1] - start[1]);
    }
    return total;
}

/**
 * A trip to a field and into a bay: along the roads (when they are quicker) to where they come closest to the
 * field, or with `part` to the first of the lanes, over the lanes, and back into `berth`. From a wagon that stands at
 * the field, and back to that, it keeps off the roads. `verb` says what is done in a lane.
 */
export function planFieldTrip(
    world: World,
    field: Field,
    vehicle: Vehicle,
    lanes: readonly Lane[],
    berth: Berth | WagonStand,
    verb: string,
    departure: Departure,
    part = false,
): FieldTrip {
    const { from, exit } = departure;
    const beside = "wagon" in berth;
    const { approach, entry } = beside ? { approach: [], entry: beforeLane(lanes[0]!) } : part ? approachLane(world, field, vehicle, from, lanes[0]!) : approachField(world, field, vehicle, from);
    const work = lanes.flatMap(({ start, end }, i): Waypoint[] => {
        const lane = `lane ${i + 1} of ${lanes.length}`;
        return [
            { x: start[0], z: start[1], working: false, why: `Turn to the start of ${lane}` },
            { x: end[0], z: end[1], working: true, why: `${verb} ${lane}` },
        ];
    });
    const out = beside
        ? overField(world, berth, departure, { x: entry[0], z: entry[1], why: `Reach the first lane of ${field.name}` })
        : avoidBuildings(world.resource(Structures).list, vehicle.position, [...exit, ...approach]);
    return {
        path: [...out, ...work, ...wayHome(world, vehicle, lanes[lanes.length - 1]?.end ?? entry, berth)],
        workFrom: out.length,
        workTo: out.length + work.length,
        total: pathLength(entry, work),
    };
}
