import type { World } from "@dylanebert/shallot";
import { closestOnSegment, Roads, route } from "../roads";
import { avoidBuildings, Structures, type Parking } from "../structures";
import { FIELD_ID, Ground, PAGE } from "../terrain";
import type { Vehicle, Waypoint } from "../vehicles";
import { center, type Point2 } from "./geometry";
import type { Field } from ".";

/** What harvesting, sowing and working the soil share: lanes over a field, the trip there and back, and marking the ground worked. */

/** Lanes overlap a little so no strip is left between passes. */
export const LANE_OVERLAP = 0.9;
/** How far past its outline a field is worked, so the ground cells its edge runs through all are. */
export const EDGE_MARGIN = 0.75;

/** What lane planning needs to know about a machine that works a field. */
export interface Cutter {
    /** meters worked across in one pass */
    workWidth: number;
    /** meters along the ground it works at once, and that it needs beyond the field's ends */
    reach: number;
}

/**
 * Back-and-forth lanes that cover a field, starting near `start`. Lanes run parallel to the field's longest
 * edge, spaced a little under one working width apart. Each lane spans the field's extent across its whole
 * strip, plus half the machine's reach at both ends so its footprint reaches the field's edges.
 * `margin` grows the covered area past the outline on every side, so nothing is left out along the edge.
 * Returns the waypoints after `start`.
 */
export function harvestPath(points: readonly Point2[], start: Point2, cutter: Cutter, margin = 0): Point2[] {
    const width = cutter.workWidth * LANE_OVERLAP;
    // Lane direction a: the longest edge; b is across the lanes.
    let ax = 1;
    let az = 0;
    let longest = 0;
    for (let i = 0; i < points.length; i++) {
        const p = points[i]!;
        const q = points[(i + 1) % points.length]!;
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (length > longest) {
            longest = length;
            ax = (q[0] - p[0]) / length;
            az = (q[1] - p[1]) / length;
        }
    }
    const bx = -az;
    const bz = ax;
    const local = points.map((p) => [p[0] * ax + p[1] * az, p[0] * bx + p[1] * bz] as const);
    const vs = local.map((p) => p[1]);
    const vMin = Math.min(...vs) - margin;
    const vMax = Math.max(...vs) + margin;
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

    const startU = start[0] * ax + start[1] * az;
    const startV = start[0] * bx + start[1] * bz;
    const lanes: number[] = [];
    for (let i = 0; i < count; i++) lanes.push(count > 1 ? vMin + half + i * step : (vMin + vMax) / 2);
    if (Math.abs(startV - vMax) < Math.abs(startV - vMin)) lanes.reverse();

    const toWorld = (u: number, v: number): Point2 => [u * ax + v * bx, u * az + v * bz];
    const out: Point2[] = [];
    const reach = cutter.reach / 2;
    // The first lane runs away from the end nearer the start.
    let forward: boolean | null = null;
    for (const v of lanes) {
        const range = extent(v - half - margin, v + half + margin);
        if (!range) continue;
        const [u0, u1] = [range[0] - margin - reach, range[1] + margin + reach];
        forward ??= Math.abs(startU - u0) <= Math.abs(startU - u1);
        out.push(forward ? toWorld(u0, v) : toWorld(u1, v), forward ? toWorld(u1, v) : toWorld(u0, v));
        forward = !forward;
    }
    return out;
}

/** A random point on the outline, picked along its length. */
export function randomEdgePoint(points: readonly Point2[], random = Math.random): Point2 {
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
 * `mark` gets a cell's value and place, and gives back the same value to leave it. Returns the m² marked.
 */
export function markSwath(
    world: World,
    id: number,
    a: Point2,
    b: Point2,
    heading: number,
    cutter: Cutter,
    mark: (value: number, x: number, z: number) => number,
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
            const page = cover.pageAt(i >> 6, j >> 6);
            if (!page) continue;
            const x = i & (PAGE - 1);
            const z = j & (PAGE - 1);
            const value = page.data[z * PAGE + x]!;
            if ((value & FIELD_ID) !== id) continue;
            const next = mark(value, cover.center(i), cover.center(j));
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
    /** set where it drives in front first: how far ahead of its middle it reaches with what it fetches or brings */
    front?: number;
}

/** The way from a point back into a bay. */
export function wayHome(world: World, vehicle: Vehicle, from: Point2, { parking, bay, forward, front }: Berth): Waypoint[] {
    if (front !== undefined) {
        const [first, ...last] = parking.driveInto(bay, forward ?? 0, front);
        return avoidBuildings(world.resource(Structures).list, from, [
            ...route(world.resource(Roads).graph, from, [first!.x, first!.z], vehicle.topSpeed, { preferRoads: true, arrive: first!.why }),
            ...last,
        ]);
    }
    const { length, towed, topSpeed } = vehicle;
    return avoidBuildings(world.resource(Structures).list, from, [
        ...route(world.resource(Roads).graph, from, parking.apron(bay, length, towed), topSpeed, { preferRoads: true, arrive: `Reach the front of the ${parking.bayCount > 1 ? "barn" : "parking space"}` }),
        ...parking.enterBay(bay, length, towed, forward),
    ]);
}

export interface FieldTrip {
    path: Waypoint[];
    /** path index of the first waypoint on the field, and the one after the last lane */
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
export function leaving(vehicle: Vehicle, { parking, bay, front }: Berth, towed = vehicle.towed): Departure {
    if (front !== undefined) {
        const exit = parking.backOut(bay, front);
        const { x, z } = exit[exit.length - 1]!;
        return { from: [x, z], exit };
    }
    return { from: parking.apron(bay, vehicle.length, towed), exit: parking.leaveBay(bay, vehicle.length, towed) };
}

/**
 * A trip to a field and into a bay: along the roads (when they are quicker) to where they come closest to the
 * field, lanes over the whole of it, and back into `berth`. `verb` says what is done in a lane. It sets off from
 * the berth unless told otherwise.
 */
export function planFieldTrip(
    world: World,
    field: Field,
    vehicle: Vehicle,
    cutter: Cutter,
    berth: Berth,
    verb: string,
    { from, exit } = leaving(vehicle, berth),
): FieldTrip {
    const approach = route(world.resource(Roads).graph, from, center(field.points), vehicle.topSpeed, {
        preferRoads: true,
        area: field.points,
        arrive: `Enter ${field.name}`,
    });
    const last = approach[approach.length - 1];
    const entry: Point2 = last ? [last.x, last.z] : nearestEdgePoint(field.points, from);
    const corners = harvestPath(field.points, entry, cutter, EDGE_MARGIN);
    const lanes = corners.map(([x, z], i): Waypoint => {
        const lane = `lane ${Math.floor(i / 2) + 1} of ${corners.length / 2}`;
        return { x, z, working: i % 2 === 1, why: i % 2 === 1 ? `${verb} ${lane}` : `Turn to the start of ${lane}` };
    });
    const out = avoidBuildings(world.resource(Structures).list, vehicle.position, [...exit, ...approach]);
    const end = lanes[lanes.length - 1] ?? { x: entry[0], z: entry[1] };
    return {
        path: [...out, ...lanes, ...wayHome(world, vehicle, [end.x, end.z], berth)],
        workFrom: out.length,
        workTo: out.length + lanes.length,
        total: pathLength(entry, lanes),
    };
}
