import type { Point2 } from "../fields/geometry";

/** How the next stretch of a road is drawn: straight, bent toward a clicked point, or flowing on from the last. */
export type RoadShape = "straight" | "curved" | "smooth";
export const ROAD_SHAPE_LIST: readonly RoadShape[] = ["straight", "curved", "smooth"];

/** The centerline of one stretch of road, as points close enough together to look smooth. */
export interface Curve {
    /** from the start to the end, both included */
    path: Point2[];
    /** unit direction of travel at the end */
    direction: Point2;
    /** smallest radius along it, meters; Infinity when straight */
    radius: number;
}

/** Furthest the drawn points may cut inside the true curve, meters. */
const TOLERANCE = 0.05;
/** Most a curve turns at one point, radians: gentle enough that vehicles don't brake as for a corner. */
const MAX_TURN = 0.15;
/** Sharpest an arc may set off from its start direction, radians: at 135° it turns through 270°. */
const MAX_ARC_ANGLE = (Math.PI * 3) / 4;
/** Fine steps used to measure a bend before choosing its points. */
const FINE = 256;

/** Unit vector from a to b. */
export function directionTo(a: Point2, b: Point2): Point2 {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return length > 0 ? [(b[0] - a[0]) / length, (b[1] - a[1]) / length] : [0, 0];
}

/** Angle from direction u to v, radians, signed. */
function turnBetween(u: Point2, v: Point2): number {
    return Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]);
}

/** How far a curve of this radius may turn between two points. */
function turnStep(radius: number): number {
    return Math.min(MAX_TURN, 2 * Math.acos(Math.max(0, 1 - TOLERANCE / radius)));
}

export function straight(a: Point2, b: Point2): Curve {
    return { path: [a, b], direction: directionTo(a, b), radius: Infinity };
}

/** A curve from a to b that leaves a toward `bend` and arrives at b from it (a quadratic Bézier). */
export function bendVia(a: Point2, bend: Point2, b: Point2): Curve {
    // A bend on top of either end says nothing about direction.
    if (Math.hypot(bend[0] - a[0], bend[1] - a[1]) < 0.5 || Math.hypot(bend[0] - b[0], bend[1] - b[1]) < 0.5)
        return straight(a, b);
    const fine: Point2[] = [];
    for (let i = 0; i <= FINE; i++) {
        const t = i / FINE;
        const u = 1 - t;
        fine.push([
            u * u * a[0] + 2 * u * t * bend[0] + t * t * b[0],
            u * u * a[1] + 2 * u * t * bend[1] + t * t * b[1],
        ]);
    }
    // Points needed up to each fine point: more where it turns more tightly.
    const need = [0, 0];
    let radius = Infinity;
    for (let i = 1; i < FINE; i++) {
        const [p, q, r] = [fine[i - 1]!, fine[i]!, fine[i + 1]!];
        const turn = Math.abs(turnBetween([q[0] - p[0], q[1] - p[1]], [r[0] - q[0], r[1] - q[1]]));
        const length = (Math.hypot(q[0] - p[0], q[1] - p[1]) + Math.hypot(r[0] - q[0], r[1] - q[1])) / 2;
        const here = turn > 1e-9 ? length / turn : Infinity;
        radius = Math.min(radius, here);
        need.push(need[i]! + (turn > 1e-9 ? turn / turnStep(here) : 0));
    }
    const total = need[FINE]!;
    const steps = Math.max(1, Math.ceil(total - 1e-6));
    const path: Point2[] = [a];
    for (let i = 1, step = 1; i < FINE && step < steps; i++)
        if (need[i]! >= (total * step) / steps) {
            path.push(fine[i]!);
            while (step < steps && need[i]! >= (total * step) / steps) step++;
        }
    path.push(b);
    return { path, direction: directionTo(bend, b), radius };
}

/** The circular arc that leaves a in `direction` and ends at b, or null when b is too far behind a. */
export function arcTo(a: Point2, direction: Point2, b: Point2): Curve | null {
    const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const off = turnBetween(direction, directionTo(a, b));
    if (Math.abs(off) > MAX_ARC_ANGLE) return null;
    if (Math.abs(off) < 1e-3) return straight(a, b);
    const radius = chord / (2 * Math.sin(Math.abs(off)));
    const steps = Math.max(2, Math.ceil((2 * Math.abs(off)) / turnStep(radius)));
    const start = Math.atan2(direction[1], direction[0]);
    const path: Point2[] = [a];
    for (let i = 1; i < steps; i++) {
        // After turning by 2φ the arc is a chord of 2r·sin φ away, in the direction φ off the start.
        const phi = (off * i) / steps;
        const reach = 2 * radius * Math.sin(Math.abs(phi));
        path.push([a[0] + Math.cos(start + phi) * reach, a[1] + Math.sin(start + phi) * reach]);
    }
    path.push(b);
    return { path, direction: [Math.cos(start + 2 * off), Math.sin(start + 2 * off)], radius };
}
