import type { Point2 } from "../fields/geometry";
import type { Waypoint } from "../vehicles/vehicle";
import type { Structure } from "./structure";

/** What a way is found round: a building, or something that stands about. */
export type Obstacle = Pick<Structure, "position" | "width" | "depth" | "name" | "label" | "toLocal" | "toWorld" | "contains">;

/** Meters a vehicle's line keeps from a building's walls, and how far out it rounds the corners: a trailer cuts in. */
export const CLEARANCE = 3.5;
export const CORNER = 6;
/** Buildings this far to the side of a leg are not looked at for a way round. */
const REACH = 80;

/** Whether a → b crosses a building's footprint grown by the clearance. */
function crosses(structure: Obstacle, a: Point2, b: Point2): boolean {
    const p = structure.toLocal(...a);
    const q = structure.toLocal(...b);
    const half = [structure.width / 2 + CLEARANCE, structure.depth / 2 + CLEARANCE];
    let from = 0;
    let to = 1;
    for (const i of [0, 1] as const) {
        const d = q[i] - p[i];
        if (Math.abs(d) < 1e-9) {
            if (Math.abs(p[i]) >= half[i]!) return false;
            continue;
        }
        const t0 = (-half[i]! * Math.sign(d) - p[i]) / d;
        const t1 = (half[i]! * Math.sign(d) - p[i]) / d;
        from = Math.max(from, t0);
        to = Math.min(to, t1);
    }
    return from < to;
}

/** A corner to round, and the building it belongs to. */
interface Corner {
    at: Point2;
    building: Obstacle;
}

/** The corners to round on the shortest way from a to b past the buildings; none if the way is clear or shut. */
function around(structures: readonly Obstacle[], a: Point2, b: Point2): Corner[] {
    // A building the leg starts or ends beside doesn't bar that leg.
    const beside = (p: Point2) => new Set(structures.filter((s) => s.contains(...p, CLEARANCE)));
    const atStart = beside(a);
    const atEnd = beside(b);
    const clear = (i: number, j: number, p: Point2, q: Point2) =>
        !structures.some((s) => !(i === 0 && atStart.has(s)) && !(j === 1 && atEnd.has(s)) && crosses(s, p, q));
    if (clear(0, 1, a, b)) return [];
    const points: Point2[] = [a, b];
    const owners: (Obstacle | null)[] = [null, null];
    for (const s of structures) {
        const w = s.width / 2 + CORNER;
        const d = s.depth / 2 + CORNER;
        for (const [x, z] of [[-w, -d], [w, -d], [w, d], [-w, d]] as const) {
            const corner = s.toWorld(x, z);
            if (structures.some((other) => other.contains(...corner, CLEARANCE))) continue;
            points.push(corner);
            owners.push(s);
        }
    }
    // Dijkstra from a (0) to b (1).
    const cost = points.map((_, i) => (i ? Infinity : 0));
    const previous = points.map(() => -1);
    const open = new Set(points.keys());
    while (open.size) {
        const i = [...open].reduce((best, k) => (cost[k]! < cost[best]! ? k : best));
        open.delete(i);
        if (i === 1 || cost[i] === Infinity) break;
        for (const j of open) {
            const [p, q] = [points[i]!, points[j]!];
            const total = cost[i]! + Math.hypot(q[0] - p[0], q[1] - p[1]);
            if (total >= cost[j]! || !clear(i, j, p, q)) continue;
            cost[j] = total;
            previous[j] = i;
        }
    }
    const via: Corner[] = [];
    for (let i = previous[1]!; i > 0; i = previous[i]!) via.unshift({ at: points[i]!, building: owners[i]! });
    return via;
}

/**
 * A path from `from` that goes round the buildings its straight legs would cut through. A leg that starts or ends
 * beside a building, such as out of a barn's bay, is left alone with that building; so is reversing.
 */
export function avoidBuildings(structures: readonly Obstacle[], from: Point2, path: readonly Waypoint[]): Waypoint[] {
    const out: Waypoint[] = [];
    let a = from;
    for (const point of path) {
        const b: Point2 = [point.x, point.z];
        if (!point.reverse) {
            const near = structures.filter(({ position: [x, z] }) => {
                const t = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) ** 2 || 1)));
                return Math.hypot(a[0] + (b[0] - a[0]) * t - x, a[1] + (b[1] - a[1]) * t - z) < REACH;
            });
            for (const { at: [x, z], building } of around(near, a, b))
                out.push({ x, z, maxSpeed: point.maxSpeed, why: `Go round ${building.name || building.label.toLowerCase()}` });
        }
        out.push(point);
        a = b;
    }
    return out;
}
