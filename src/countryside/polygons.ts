import { bounds, type Point2, rowSpans, signedArea } from "../fields/geometry";
import { closestOnSegment, type RoadGraph } from "../roads/graph";

/** Leave out the points of a line that are within `tolerance` of the line through the others (Douglas-Peucker). */
export function simplify(points: readonly Point2[], tolerance: number): Point2[] {
    if (points.length < 3) return [...points];
    const [a, b] = [points[0]!, points.at(-1)!];
    let worst = 0;
    let at = 0;
    for (let i = 1; i + 1 < points.length; i++) {
        const { distance } = closestOnSegment(...points[i]!, { x: a[0], z: a[1] }, { x: b[0], z: b[1] });
        if (distance > worst) [worst, at] = [distance, i];
    }
    if (worst <= tolerance) return [a, b];
    return [...simplify(points.slice(0, at + 1), tolerance), ...simplify(points.slice(at), tolerance).slice(1)];
}

/** `simplify` for a closed outline. */
export function simplifyLoop(points: readonly Point2[], tolerance: number): Point2[] {
    let far = 0;
    points.forEach((p, i) => {
        if (Math.hypot(p[0] - points[0]![0], p[1] - points[0]![1]) > Math.hypot(points[far]![0] - points[0]![0], points[far]![1] - points[0]![1])) far = i;
    });
    if (far === 0) return [...points];
    const there = simplify(points.slice(0, far + 1), tolerance);
    const back = simplify([...points.slice(far), points[0]!], tolerance);
    return [...there, ...back.slice(1, -1)];
}

/** Cut an outline in two along the line through `at` in `direction`, at the stretch inside it nearest to `at`. Null when the line misses it. */
export function cut(points: readonly Point2[], at: Point2, direction: Point2): [Point2[], Point2[]] | null {
    const side = (p: Point2) => (p[0] - at[0]) * direction[1] - (p[1] - at[1]) * direction[0];
    const crossings: { edge: number; along: number; point: Point2 }[] = [];
    for (let i = 0; i < points.length; i++) {
        const [a, b] = [points[i]!, points[(i + 1) % points.length]!];
        const [sa, sb] = [side(a), side(b)];
        if (sa >= 0 === sb >= 0) continue;
        const t = sa / (sa - sb);
        const point: Point2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        crossings.push({ edge: i, along: (point[0] - at[0]) * direction[0] + (point[1] - at[1]) * direction[1], point });
    }
    crossings.sort((a, b) => a.along - b.along);
    let best: [(typeof crossings)[number], (typeof crossings)[number]] | null = null;
    let nearest = Infinity;
    // Sorted along the line, it is inside between the first and second, the third and fourth, and so on.
    for (let i = 0; i + 1 < crossings.length; i += 2) {
        const [p, q] = [crossings[i]!, crossings[i + 1]!];
        const distance = p.along <= 0 && q.along >= 0 ? 0 : Math.min(Math.abs(p.along), Math.abs(q.along));
        if (distance < nearest) [nearest, best] = [distance, [p, q]];
    }
    if (!best) return null;
    const [p, q] = best[0].edge < best[1].edge ? best : [best[1], best[0]];
    const clean = (loop: Point2[]) => loop.filter((v, i) => Math.hypot(v[0] - loop[(i + 1) % loop.length]![0], v[1] - loop[(i + 1) % loop.length]![1]) > 0.01);
    const first = clean([p.point, ...points.slice(p.edge + 1, q.edge + 1), q.point]);
    const second = clean([q.point, ...points.slice(q.edge + 1), ...points.slice(0, p.edge + 1), p.point]);
    return first.length > 2 && second.length > 2 ? [first, second] : null;
}

/** Shared ground that is only two outlines lying along each other, m². */
const SEAM = 20;

/** Whether two outlines share any ground worth the name, whatever their shapes; lying side by side doesn't count. */
export function overlap(a: readonly Point2[], b: readonly Point2[]): boolean {
    const [ax0, az0, ax1, az1] = bounds(a);
    const [bx0, bz0, bx1, bz1] = bounds(b);
    const [from, to] = [Math.max(az0, bz0), Math.min(az1, bz1)];
    if (ax0 >= bx1 || bx0 >= ax1 || from >= to) return false;
    const rows = Math.max(20, Math.min(400, Math.ceil(to - from)));
    const step = (to - from) / rows;
    let shared = 0;
    for (let n = 0; n < rows; n++) {
        const z = from + (n + 0.5) * step;
        const others = rowSpans(b, z);
        for (const [p, q] of rowSpans(a, z)) for (const [r, s] of others) shared += Math.max(0, Math.min(q, s) - Math.max(p, r)) * step;
        if (shared > SEAM) return true;
    }
    return false;
}

/** The direction an outline is longest in, its extent that way and across, and its middle. */
export function longAxis(points: readonly Point2[]): { direction: Point2; length: number; width: number; middle: Point2 } {
    let best = { direction: [1, 0] as Point2, length: 0, width: Infinity, middle: points[0]! };
    // The smallest box around it lies along one of its sides.
    for (let i = 0; i < points.length; i++) {
        const [a, b] = [points[i]!, points[(i + 1) % points.length]!];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-6) continue;
        const [ux, uz] = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
        let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
        for (const [x, z] of points) {
            const [u, v] = [x * ux + z * uz, z * ux - x * uz];
            [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
        }
        const [du, dv] = [u1 - u0, v1 - v0];
        if (du * dv >= best.length * best.width) continue;
        const [u, v] = [(u0 + u1) / 2, (v0 + v1) / 2];
        const middle: Point2 = [u * ux - v * uz, u * uz + v * ux];
        best = du >= dv ? { direction: [ux, uz], length: du, width: dv, middle } : { direction: [-uz, ux], length: dv, width: du, middle };
    }
    return best;
}

/** The blocks of land the roads close in, as the nodes round them. Dead ends are left out of account. */
export function blocks(graph: RoadGraph): number[][] {
    const next = new Map<number, Set<number>>([...graph.nodes.keys()].map((id) => [id, new Set()]));
    for (const { a, b } of graph.edges.values()) {
        next.get(a)!.add(b);
        next.get(b)!.add(a);
    }
    const ends = [...next.keys()].filter((id) => next.get(id)!.size === 1);
    for (let end = ends.pop(); end !== undefined; end = ends.pop()) {
        for (const other of next.get(end)!) {
            const others = next.get(other)!;
            others.delete(end);
            if (others.size === 1) ends.push(other);
        }
        next.get(end)!.clear();
    }
    const around = new Map<number, number[]>();
    for (const [id, others] of next) {
        const { x, z } = graph.node(id);
        const angle = (other: number) => Math.atan2(graph.node(other).z - z, graph.node(other).x - x);
        around.set(id, [...others].sort((p, q) => angle(p) - angle(q)));
    }
    const walked = new Set<string>();
    const found: number[][] = [];
    for (const [start, others] of around)
        for (const first of others) {
            const loop: number[] = [];
            let [from, to] = [start, first];
            while (!walked.has(`${from}>${to}`)) {
                walked.add(`${from}>${to}`);
                loop.push(from);
                // Always the next road clockwise, which keeps one block on the same side.
                const turns = around.get(to)!;
                const on = turns[(turns.indexOf(from) + turns.length - 1) % turns.length]!;
                [from, to] = [to, on];
            }
            // The walk around the outside of it all goes the other way.
            if (loop.length > 2 && signedArea(loop.map((id) => [graph.node(id).x, graph.node(id).z])) < -1) found.push(loop);
        }
    return found;
}
