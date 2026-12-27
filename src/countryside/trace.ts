import { center, type Point2, polygonArea, rowSpans, signedArea } from "../fields/geometry";
import { closestOnSegment } from "../roads/graph";
import { simplifyLoop } from "./polygons";

/** Numbers over a rectangle of ground, one every `cell` meters: ground where they are above zero is part of a shape. */
export class Raster {
    readonly x0: number;
    readonly z0: number;
    readonly across: number;
    readonly down: number;
    readonly cell: number;
    readonly values: Float32Array;

    constructor(x0: number, z0: number, across: number, down: number, cell: number) {
        [this.x0, this.z0, this.across, this.down, this.cell] = [x0, z0, across, down, cell];
        this.values = new Float32Array(across * down);
    }

    /** One that covers an outline with a cell to spare all round, its samples `cell` meters apart. */
    static around([minX, minZ, maxX, maxZ]: readonly [number, number, number, number], cell: number): Raster {
        const [i0, j0] = [Math.floor(minX / cell) - 1, Math.floor(minZ / cell) - 1];
        return new Raster(i0 * cell, j0 * cell, Math.ceil(maxX / cell) + 2 - i0, Math.ceil(maxZ / cell) + 2 - j0, cell);
    }

    x(i: number): number {
        return this.x0 + i * this.cell;
    }

    z(j: number): number {
        return this.z0 + j * this.cell;
    }

    /** Set what is inside an outline to `inside`, and the rest to `outside`. */
    fill(points: readonly Point2[], inside: number, outside: number): void {
        this.values.fill(outside);
        for (let j = 0; j < this.down; j++)
            for (const [from, to] of rowSpans(points, this.z(j))) {
                const first = Math.max(0, Math.ceil((from - this.x0) / this.cell));
                const last = Math.min(this.across - 1, Math.ceil((to - this.x0) / this.cell) - 1);
                for (let i = first; i <= last; i++) this.values[j * this.across + i] = inside;
            }
    }

    /** Visit the samples within `reach` meters of a line, with how far from it they are. */
    near(a: Point2, b: Point2, reach: number, visit: (k: number, distance: number) => void): void {
        const index = (v: number, from: number, count: number) => Math.max(0, Math.min(count - 1, Math.round((v - from) / this.cell)));
        const [i0, i1] = [index(Math.min(a[0], b[0]) - reach, this.x0, this.across), index(Math.max(a[0], b[0]) + reach, this.x0, this.across)];
        const [j0, j1] = [index(Math.min(a[1], b[1]) - reach, this.z0, this.down), index(Math.max(a[1], b[1]) + reach, this.z0, this.down)];
        const [p, q] = [{ x: a[0], z: a[1] }, { x: b[0], z: b[1] }];
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const { distance } = closestOnSegment(this.x(i), this.z(j), p, q);
                if (distance <= reach) visit(j * this.across + i, distance);
            }
    }

    /** Even the numbers out with those beside them, `times` over. */
    smooth(times: number): void {
        const { across, down, values } = this;
        for (let n = 0; n < times; n++) {
            const was = values.slice();
            for (let j = 1; j + 1 < down; j++)
                for (let i = 1; i + 1 < across; i++) {
                    const k = j * across + i;
                    values[k] = was[k]! / 2 + (was[k - 1]! + was[k + 1]! + was[k - across]! + was[k + across]!) / 8;
                }
        }
    }

    /** How far each sample is from the nearest one that is `marked`, in meters. */
    distances(marked: (k: number) => boolean): Float32Array {
        const { across, down, cell } = this;
        const out = new Float32Array(across * down);
        for (let k = 0; k < out.length; k++) out[k] = marked(k) ? 0 : Infinity;
        const [side, slant] = [cell, cell * Math.SQRT2];
        // Down from the top left, then back up: each sample takes the shortest way by one that has been done.
        for (const dir of [1, -1])
            for (let n = 0, k = dir > 0 ? 0 : out.length - 1; n < out.length; n++, k += dir) {
                let d = out[k]!;
                if (d === 0) continue;
                const i = k % across;
                const up = k - dir * across;
                if (dir > 0 ? i > 0 : i + 1 < across) d = Math.min(d, out[k - dir]! + side);
                if (up >= 0 && up < out.length) {
                    d = Math.min(d, out[up]! + side);
                    if (i > 0) d = Math.min(d, out[up - 1]! + slant);
                    if (i + 1 < across) d = Math.min(d, out[up + 1]! + slant);
                }
                out[k] = d;
            }
        return out;
    }

    /**
     * The outlines of the ground above zero, exact along straight edges where the numbers are distances. `outer`
     * go round ground, `holes` round what is left out in the middle of it.
     */
    trace(): { outer: Point2[][]; holes: Point2[][] } {
        const { across, down, values } = this;
        /** Where the outline goes on from each side of a square it crosses: 2k for the side toward +x from sample k, 2k + 1 toward +z. */
        const next = new Map<number, number>();
        for (let j = 0; j + 1 < down; j++)
            for (let i = 0; i + 1 < across; i++) {
                const k = j * across + i;
                const all = Number(values[k]! > 0) + Number(values[k + 1]! > 0) + Number(values[k + across]! > 0) + Number(values[k + across + 1]! > 0);
                if (all === 0 || all === 4) continue;
                const corners = [k, k + 1, k + across + 1, k + across];
                const inside = corners.map((c) => values[c]! > 0);
                const sides = [2 * k, 2 * (k + 1) + 1, 2 * (k + across), 2 * k + 1];
                const crossed = [0, 1, 2, 3].filter((s) => inside[s] !== inside[(s + 1) % 4]);
                // Where opposite corners are inside, the middle tells whether they hang together.
                const joined = crossed.length === 2 || corners.reduce((sum, c) => sum + values[c]!, 0) > 0;
                for (const [n, s] of crossed.entries()) {
                    if (!inside[s]) continue;
                    next.set(sides[s]!, sides[crossed[(n + (joined ? 1 : crossed.length - 1)) % crossed.length]!]!);
                }
            }
        const point = (side: number): Point2 => {
            const k = side >> 1;
            const other = side & 1 ? k + across : k + 1;
            const t = values[k]! / (values[k]! - values[other]!);
            const [i, j] = [k % across, Math.floor(k / across)];
            return side & 1 ? [this.x(i), this.z(j) + t * this.cell] : [this.x(i) + t * this.cell, this.z(j)];
        };
        const outer: Point2[][] = [];
        const holes: Point2[][] = [];
        while (next.size) {
            const loop: Point2[] = [];
            for (let at = next.keys().next().value!; next.has(at); ) {
                loop.push(point(at));
                const on = next.get(at)!;
                next.delete(at);
                at = on;
            }
            (signedArea(loop) < 0 ? outer : holes).push(loop);
        }
        return { outer, holes };
    }
}

/** A traced outline with only the corners it needs, and those a square cut off put back where they `may` be. */
export function tidy(loop: readonly Point2[], tolerance: number, cell: number, may: (corner: Point2) => boolean = () => true): Point2[] {
    // Begun at a corner, as where it begins stays one: whatever is furthest from the middle is.
    const [mx, mz] = center(loop);
    const far = (p: Point2) => Math.hypot(p[0] - mx, p[1] - mz);
    const from = loop.reduce((best, p, i) => (far(p) > far(loop[best]!) ? i : best), 0);
    const points = simplifyLoop([...loop.slice(from), ...loop.slice(0, from)], tolerance);
    // Between two long sides, a few short ones across a corner become that corner.
    const n = points.length;
    const at = (i: number) => points[(i + n) % n]!;
    const long = points.map((_, i) => i).filter((i) => Math.hypot(at(i + 1)[0] - at(i)[0], at(i + 1)[1] - at(i)[1]) > cell * 3);
    if (long.length < 2) return points;
    const out: Point2[] = [];
    for (const [k, i] of long.entries()) {
        const j = long[(k + 1) % long.length]! + (k + 1 === long.length ? n : 0);
        const [a, b, c, d] = [at(i), at(i + 1), at(j), at(j + 1)];
        const between = Array.from({ length: j - i }, (_, m) => at(i + 1 + m));
        const [u, v] = [[b[0] - a[0], b[1] - a[1]], [d[0] - c[0], d[1] - c[1]]] as [Point2, Point2];
        const across = u[0] * v[1] - u[1] * v[0];
        const t = ((c[0] - a[0]) * v[1] - (c[1] - a[1]) * v[0]) / across;
        const corner: Point2 = [a[0] + u[0] * t, a[1] + u[1] * t];
        const near = Math.abs(across) > 0.2 * Math.hypot(...u) * Math.hypot(...v) && between.every((p) => Math.hypot(corner[0] - p[0], corner[1] - p[1]) < cell * 2.5) && may(corner);
        out.push(...(near ? [corner] : between));
    }
    return out;
}

export const largest = (loops: readonly Point2[][]): Point2[] | null => loops.reduce<Point2[] | null>((best, loop) => (!best || polygonArea(loop) > polygonArea(best) ? loop : best), null);
