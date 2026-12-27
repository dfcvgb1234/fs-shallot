import type { V3 } from "./shapes";

/** The squared distance to a set of planes, weighed by the area of their faces: ten numbers of a symmetric matrix, and that area. */
type Quadric = number[];
const quadric = (n: V3, d: number, area: number): Quadric =>
    [n[0] * n[0], n[0] * n[1], n[0] * n[2], n[0] * d, n[1] * n[1], n[1] * n[2], n[1] * d, n[2] * n[2], n[2] * d, d * d, 1].map((v) => v * area);
const distance = (q: Quadric, [x, y, z]: V3) =>
    Math.max(0, q[0]! * x * x + 2 * q[1]! * x * y + 2 * q[2]! * x * z + 2 * q[3]! * x + q[4]! * y * y + 2 * q[5]! * y * z + 2 * q[6]! * y + q[7]! * z * z + 2 * q[8]! * z + q[9]!);

/** The cosine of the most a face may turn when an edge is merged, so that round corners stay round and flat sides flat. */
const TURN = 0.93;

type Triangle = [V3, V3, V3];
const normal = (a: V3, b: V3, c: V3): V3 => {
    const [u, v] = [b.map((p, i) => p - a[i]!), c.map((p, i) => p - a[i]!)] as [V3, V3];
    return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
};

/**
 * Fewer triangles for the same solid: merges the ends of the edge that changes its shape the least, as long as that moves the
 * surface by less than `slack` meters, or until `most` triangles are left.
 */
export function simplify(triangles: readonly Triangle[], slack: number, most = 0): Triangle[] {
    const points: V3[] = [];
    const known = new Map<string, number>();
    const vertex = (p: V3) => {
        const key = p.map((v) => Math.round(v * 1e5)).join();
        let i = known.get(key);
        if (i === undefined) known.set(key, (i = points.push(p) - 1));
        return i;
    };
    const faces: ([number, number, number] | null)[] = triangles.map((t) => t.map(vertex) as [number, number, number]).filter(([a, b, c]) => a !== b && b !== c && a !== c);
    const around: Set<number>[] = points.map(() => new Set());
    const quadrics: Quadric[] = points.map(() => new Array(11).fill(0));
    faces.forEach((face, i) => {
        const [a, b, c] = face!.map((v) => points[v]!) as Triangle;
        const n = normal(a, b, c);
        const size = Math.hypot(...n);
        for (const v of face!) around[v]!.add(i);
        if (size < 1e-12) return;
        const unit = n.map((v) => v / size) as V3;
        const q = quadric(unit, -(unit[0] * a[0] + unit[1] * a[1] + unit[2] * a[2]), size / 2);
        for (const v of face!) quadrics[v] = quadrics[v]!.map((w, k) => w + q[k]!);
    });
    let left = faces.length;

    // A heap of edges by what merging them costs. An edge is stale once an end has changed.
    const changed = points.map(() => 0);
    const heap: { cost: number; a: number; b: number; to: V3; age: number }[] = [];
    const push = (a: number, b: number) => {
        const q = quadrics[a]!.map((v, k) => v + quadrics[b]![k]!);
        const [p, r] = [points[a]!, points[b]!];
        let [cost, to] = [Infinity, p];
        for (const at of [p, r, p.map((v, k) => (v + r[k]!) / 2) as V3]) {
            // A little of the edge's own length, so that of equal edges the short ones go first.
            const e = distance(q, at) / Math.max(q[10]!, 1e-9) + 1e-9 * Math.hypot(p[0] - r[0], p[1] - r[1], p[2] - r[2]);
            if (e < cost) [cost, to] = [e, at];
        }
        let i = heap.push({ cost, a, b, to, age: changed[a]! + changed[b]! }) - 1;
        while (i > 0 && heap[(i - 1) >> 1]!.cost > heap[i]!.cost) {
            const up = (i - 1) >> 1;
            [heap[i], heap[up]] = [heap[up]!, heap[i]!];
            i = up;
        }
    };
    const pop = () => {
        const first = heap[0]!;
        const last = heap.pop()!;
        if (heap.length) {
            heap[0] = last;
            for (let i = 0; ; ) {
                let least = i;
                for (const k of [2 * i + 1, 2 * i + 2]) if (k < heap.length && heap[k]!.cost < heap[least]!.cost) least = k;
                if (least === i) break;
                [heap[i], heap[least]] = [heap[least]!, heap[i]!];
                i = least;
            }
        }
        return first;
    };
    const neighbours = (v: number) => new Set([...around[v]!].flatMap((f) => faces[f]!).filter((w) => w !== v));
    points.forEach((_, a) => neighbours(a).forEach((b) => a < b && push(a, b)));
    const turns = (v: number, other: number, to: V3) =>
        [...around[v]!].some((f) => {
            const face = faces[f]!;
            if (face.includes(other)) return false;
            const [was, now] = [normal(...(face.map((w) => points[w]!) as Triangle)), normal(...(face.map((w) => (w === v ? to : points[w]!)) as Triangle))];
            const [l, m] = [Math.hypot(...was), Math.hypot(...now)];
            return m < 1e-10 ? l > 1e-10 : l > 1e-10 && was[0] * now[0] + was[1] * now[1] + was[2] * now[2] < TURN * l * m;
        });
    while (heap.length && left > most) {
        const { cost, a, b, to, age } = pop();
        if (cost > slack * slack) break;
        if (age !== changed[a]! + changed[b]! || !around[a]!.size || !around[b]!.size) continue;
        const theirs = neighbours(b);
        // Merging must not pinch the solid, nor turn a face over.
        if ([...neighbours(a)].filter((v) => theirs.has(v)).length !== 2 || turns(a, b, to) || turns(b, a, to)) continue;
        points[a] = to;
        quadrics[a] = quadrics[a]!.map((v, k) => v + quadrics[b]![k]!);
        for (const f of [...around[b]!]) {
            const face = faces[f]!;
            if (face.includes(a)) {
                for (const v of face) around[v]!.delete(f);
                faces[f] = null;
                left--;
            } else {
                face[face.indexOf(b)] = a;
                around[a]!.add(f);
            }
        }
        around[b]!.clear();
        changed[a]!++;
        changed[b] = Infinity;
        for (const v of neighbours(a)) push(a, v);
    }
    return faces.filter((face) => face).map((face) => face!.map((v) => points[v]!) as Triangle);
}
