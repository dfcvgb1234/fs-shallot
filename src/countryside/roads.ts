import type { Point2 } from "../fields/geometry";
import { bendVia } from "../roads/curve";
import { type Bridge, deckHeight, RoadGraph, type RoadType } from "../roads/graph";
import { type Heightmap, heightAt } from "../terrain/generate";

/** Side of the squares ways are looked for on, meters. */
const CELL = 16;
/** Lowest ground a road runs on, meters above the water. */
const DRY = 1;
/** Steepest ground a road runs on, as rise over run. */
export const MAX_GRADE = 0.18;
/** Longest bridge, in squares. */
const LONGEST_SPAN = 6;
/** Meters a road keeps from the edge of the map, and from other roads away from where they meet. */
const EDGE = 60;
const APART = 50;

/** Usual meters between crossroads. */
export const spacingFor = (size: number) => (size <= 1024 ? 380 : size <= 4096 ? 640 : 900);

interface Step {
    cell: number;
    /** whether it is reached over a bridge */
    bridge: boolean;
}

/** The map as squares a road can cross or not. */
class Squares {
    readonly across: number;
    readonly open: Uint8Array;
    readonly grade: Float32Array;
    /** squares close to a road there is already */
    readonly taken: Uint8Array;
    readonly map: Heightmap;

    constructor(map: Heightmap) {
        this.map = map;
        const { size, rockLine } = map.settings;
        this.across = Math.floor(size / CELL);
        this.open = new Uint8Array(this.across ** 2);
        this.taken = new Uint8Array(this.across ** 2);
        this.grade = new Float32Array(this.across ** 2);
        const reach = CELL / 2;
        for (let k = 0; k < this.open.length; k++) {
            const [x, z] = this.at(k);
            if (Math.max(Math.abs(x), Math.abs(z)) > size / 2 - EDGE) continue;
            const [mid, w, e, n, s] = [[0, 0], [-reach, 0], [reach, 0], [0, -reach], [0, reach]].map(([dx, dz]) => heightAt(map, x + dx!, z + dz!)) as [number, number, number, number, number];
            const grade = Math.hypot(e - w, s - n) / CELL;
            this.grade[k] = grade;
            if (Math.min(mid, w, e, n, s) > DRY && grade < MAX_GRADE * 0.8 && mid < rockLine) this.open[k] = 1;
        }
    }

    at(k: number): Point2 {
        const i = k % this.across;
        const half = this.map.settings.size / 2;
        return [(i + 0.5) * CELL - half, ((k - i) / this.across + 0.5) * CELL - half];
    }

    cell([x, z]: Point2): number {
        const index = (v: number) => Math.max(0, Math.min(this.across - 1, Math.floor((v + this.map.settings.size / 2) / CELL)));
        return index(z) * this.across + index(x);
    }

    /** Keep other roads away from a line. */
    take(points: readonly Point2[]): void {
        const r = Math.ceil(APART / CELL);
        for (let p = 0; p + 1 < points.length; p++) {
            const [a, b] = [points[p]!, points[p + 1]!];
            const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / CELL));
            for (let s = 0; s <= steps; s++) {
                const k = this.cell([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]);
                const [ci, cj] = [k % this.across, Math.floor(k / this.across)];
                for (let j = Math.max(0, cj - r); j <= Math.min(this.across - 1, cj + r); j++)
                    for (let i = Math.max(0, ci - r); i <= Math.min(this.across - 1, ci + r); i++)
                        if (Math.hypot(i - ci, j - cj) * CELL <= APART) this.taken[j * this.across + i] = 1;
            }
        }
    }

    /** The cheapest way from one square to another, off which it doesn't stray far; null where there is none that is worth it. */
    way(from: number, to: number): Step[] | null {
        const { across, open, taken, grade } = this;
        const [a, b] = [this.at(from), this.at(to)];
        const direct = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const limit = direct * 2.4 + 500;
        const near = (k: number) => {
            const [x, z] = this.at(k);
            return Math.min(Math.hypot(x - a[0], z - a[1]), Math.hypot(x - b[0], z - b[1])) < 90;
        };
        const heap = new Heap();
        const cost = new Map<number, number>([[from, 0]]);
        const came = new Map<number, { from: number; bridge: boolean }>();
        const done = new Set<number>();
        const ahead = (k: number) => {
            const [x, z] = this.at(k);
            return Math.hypot(b[0] - x, b[1] - z);
        };
        heap.push(from, ahead(from));
        const usable = (k: number) => open[k] === 1 && (taken[k] === 0 || near(k));
        for (let k = heap.pop(); k !== undefined; k = heap.pop()) {
            if (k === to) break;
            if (done.has(k)) continue;
            done.add(k);
            const [i, j] = [k % across, Math.floor(k / across)];
            const reach = (n: number, by: number, bridge: boolean) => {
                const c = cost.get(k)! + by;
                if (c + ahead(n) > limit || c >= (cost.get(n) ?? Infinity)) return;
                cost.set(n, c);
                came.set(n, { from: k, bridge });
                heap.push(n, c + ahead(n));
            };
            for (let dj = -1; dj <= 1; dj++)
                for (let di = -1; di <= 1; di++) {
                    if (!di && !dj) continue;
                    const inside = (s: number) => i + di * s >= 0 && i + di * s < across && j + dj * s >= 0 && j + dj * s < across;
                    if (!inside(1)) continue;
                    const n = k + dj * across + di;
                    const length = CELL * Math.hypot(di, dj);
                    if (usable(n)) {
                        // Between two dry squares there can still be a corner of water, or a bank.
                        if (!done.has(n) && this.clear(this.at(k), this.at(n))) reach(n, length * (1 + grade[n]! * 6), false);
                        continue;
                    }
                    if (open[n]) continue;
                    // Water, or the bank of it: over it, to the first dry ground.
                    for (let s = 2; s <= LONGEST_SPAN && inside(s) && length * s <= LONGEST_SPAN * CELL; s++) {
                        const m = k + (dj * across + di) * s;
                        if (!open[m]) continue;
                        if (usable(m) && this.spans(this.at(k), this.at(m))) reach(m, 220 + length * s * 3, true);
                        break;
                    }
                }
        }
        if (!came.has(to)) return null;
        const steps: Step[] = [];
        for (let k = to; k !== from; k = came.get(k)!.from) steps.push({ cell: k, bridge: came.get(k)!.bridge });
        return [{ cell: from, bridge: false }, ...steps.reverse()];
    }

    /** Whether a bridge can stand between two points: over water, and clear of the ground on the way. */
    private spans(a: Point2, b: Point2): boolean {
        const bridge: Bridge = { from: heightAt(this.map, ...a), to: heightAt(this.map, ...b) };
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (Math.abs(bridge.to - bridge.from) / length > 0.08) return false;
        let wet = false;
        for (let s = 1; s < length; s += 2) {
            const h = heightAt(this.map, a[0] + ((b[0] - a[0]) * s) / length, a[1] + ((b[1] - a[1]) * s) / length);
            if (h < 0) wet = true;
            if (h > deckHeight(bridge, s / length) + 0.05) return false;
        }
        return wet;
    }

    /** Whether a road can run straight between two points. */
    clear(a: Point2, b: Point2): boolean {
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const steps = Math.max(1, Math.ceil(length / 5));
        let before = heightAt(this.map, ...a);
        for (let s = 1; s <= steps; s++) {
            const p: Point2 = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps];
            const h = heightAt(this.map, ...p);
            if (h < DRY * 0.6 || Math.abs(h - before) / (length / steps) > MAX_GRADE) return false;
            before = h;
        }
        return true;
    }
}

/** The smallest value first. */
class Heap {
    private keys: number[] = [];
    private values: number[] = [];

    push(value: number, key: number): void {
        const { keys, values } = this;
        let i = keys.length;
        while (i > 0) {
            const up = (i - 1) >> 1;
            if (keys[up]! <= key) break;
            [keys[i], values[i]] = [keys[up]!, values[up]!];
            i = up;
        }
        [keys[i], values[i]] = [key, value];
    }

    pop(): number | undefined {
        const { keys, values } = this;
        const top = values[0];
        const key = keys.pop();
        const value = values.pop();
        if (key === undefined || value === undefined || keys.length === 0) return top;
        let i = 0;
        for (let down = 1; down < keys.length; down = i * 2 + 1) {
            if (down + 1 < keys.length && keys[down + 1]! < keys[down]!) down++;
            if (keys[down]! >= key) break;
            [keys[i], values[i]] = [keys[down]!, values[down]!];
            i = down;
        }
        [keys[i], values[i]] = [key, value];
        return top;
    }
}

/** A line through some of `points`, as straight as the ground allows. */
function pullStraight(squares: Squares, points: readonly Point2[]): Point2[] {
    const out = [points[0]!];
    for (let i = 0; i + 1 < points.length; ) {
        let to = i + 1;
        // Not the whole way in one: country roads bend with the land.
        for (let j = Math.min(points.length - 1, i + 22); j > to; j--)
            if (squares.clear(points[i]!, points[j]!)) to = j;
        out.push(points[to]!);
        i = to;
    }
    return out;
}

/** Round the corners of a line. */
function round(squares: Squares, points: readonly Point2[]): Point2[] {
    const out: Point2[] = [points[0]!];
    for (let i = 1; i + 1 < points.length; i++) {
        const [a, p, b] = [points[i - 1]!, points[i]!, points[i + 1]!];
        const toward = (q: Point2, by: number): Point2 => {
            const l = Math.hypot(q[0] - p[0], q[1] - p[1]);
            return [p[0] + ((q[0] - p[0]) / l) * by, p[1] + ((q[1] - p[1]) / l) * by];
        };
        const most = 0.45 * Math.min(Math.hypot(a[0] - p[0], a[1] - p[1]), Math.hypot(b[0] - p[0], b[1] - p[1]));
        let bend: Point2[] = [p];
        for (const by of [70, 45, 25, 12]) {
            const { path } = bendVia(toward(a, Math.min(by, most)), p, toward(b, Math.min(by, most)));
            if (!path.every((q, k) => k === 0 || squares.clear(path[k - 1]!, q))) continue;
            bend = path;
            break;
        }
        out.push(...bend);
    }
    return [...out, points.at(-1)!];
}

/** A public road: its ends join others, the points between only shape it. */
export interface PublicRoad {
    type: RoadType;
    points: Point2[];
    bridge: Bridge | null;
}

/** Put public roads into a network. */
export function buildRoads(graph: RoadGraph, roads: readonly PublicRoad[]): void {
    for (const { type, points, bridge } of roads) {
        const between = new Set(points.keys());
        between.delete(0);
        between.delete(points.length - 1);
        const id = graph.addRoad(points, type, between);
        const road = graph.roads.get(id);
        if (!road) continue;
        road.public = true;
        if (bridge) road.bridge = bridge;
    }
}

/**
 * The public roads of a map: crossroads strewn over the gentle ground about `spacingFor` apart, each joined to those
 * beside it, over bridges where a river is in the way. Every third road or so is a main road. Only what hangs
 * together with the most of it stays.
 */
export function layRoads(map: Heightmap, random: () => number): PublicRoad[] {
    const { size } = map.settings;
    const squares = new Squares(map);
    const spacing = spacingFor(size);
    const count = Math.max(2, Math.round((size - 2 * EDGE) / spacing));
    const pitch = (size - 2 * EDGE) / count;

    const hubs: (number | null)[] = [];
    for (let j = 0; j < count; j++)
        for (let i = 0; i < count; i++) {
            const aim = (n: number) => (n + 0.5 + (random() - 0.5) * 0.4) * pitch + EDGE - size / 2;
            const [x, z] = [aim(i), aim(j)];
            let best: number | null = null;
            let least = Infinity;
            const reach = pitch * 0.3;
            for (let dz = -reach; dz <= reach; dz += CELL)
                for (let dx = -reach; dx <= reach; dx += CELL) {
                    const k = squares.cell([x + dx, z + dz]);
                    const cost = Math.hypot(dx, dz) / reach + squares.grade[k]! * 12;
                    if (squares.open[k] && cost < least) [least, best] = [cost, k];
                }
            hubs.push(best);
        }

    // The lines of the lattice that are main roads.
    const main = () => {
        const first = Math.floor(count / 3 + random() * (count / 3));
        return (n: number) => Math.abs(n - first) % 3 === 0;
    };
    const [mainRow, mainColumn] = [main(), main()];
    const links: { from: number; to: number; main: boolean; keep: boolean }[] = [];
    for (let j = 0; j < count; j++)
        for (let i = 0; i < count; i++) {
            const from = hubs[j * count + i];
            if (from == null) continue;
            for (const [di, dj, onMain] of [[1, 0, mainRow(j)], [0, 1, mainColumn(i)]] as const) {
                const to = i + di < count && j + dj < count ? hubs[(j + dj) * count + i + di] : null;
                // A few are left out, so the blocks between them differ in size.
                const keep = onMain || random() > 0.14;
                if (to != null) links.push({ from, to, main: onMain, keep });
            }
        }
    links.sort((a, b) => Number(b.main) - Number(a.main));

    const pieces: { road: PublicRoad; ends: [number, number]; length: number }[] = [];
    for (const { from, to, main: onMain, keep } of links) {
        const steps = keep ? squares.way(from, to) : null;
        if (!steps) continue;
        const type: RoadType = onMain ? "asphalt-road" : "dirt-road";
        const roads: PublicRoad[] = [];
        let run: Point2[] = [squares.at(from)];
        const finish = () => {
            if (run.length > 1) roads.push({ type, points: round(squares, pullStraight(squares, run)), bridge: null });
        };
        for (const step of steps.slice(1)) {
            const at = squares.at(step.cell);
            if (step.bridge) {
                finish();
                const start = run.at(-1)!;
                roads.push({ type, points: [start, at], bridge: { from: heightAt(map, ...start), to: heightAt(map, ...at) } });
                run = [at];
            } else run.push(at);
        }
        finish();
        for (const road of roads) {
            squares.take(road.points);
            const length = road.points.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - road.points[i - 1]![0], p[1] - road.points[i - 1]![1]) : 0), 0);
            pieces.push({ road, ends: [from, to], length });
        }
    }

    // Which crossroads hang together, and the longest network of them.
    const group = new Map<number, number>();
    const root = (k: number): number => {
        const up = group.get(k) ?? k;
        return up === k ? k : root(up);
    };
    for (const { ends } of pieces) group.set(root(ends[0]), root(ends[1]));
    const total = new Map<number, number>();
    for (const { ends, length } of pieces) total.set(root(ends[0]), (total.get(root(ends[0])) ?? 0) + length);
    const biggest = [...total].reduce((a, b) => (b[1] > a[1] ? b : a), [-1, 0])[0];
    return pieces.filter(({ ends }) => root(ends[0]) === biggest).map(({ road }) => road);
}
