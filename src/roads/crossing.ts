import type { Point2 } from "../fields/geometry";
import { type Heightmap, heightAt } from "../terrain/generate";
import { type Bridge, closestOnSegment, deckHeight } from "./graph";

/** Longest bridge the player can build, meters. */
export const LONGEST_BRIDGE = 100;
/** Steepest a bridge may run from one bank to the other, as rise over run. */
const MAX_TILT = 0.08;
/** Lowest ground a drawn bridge ends on, meters above the water, and how far back from the water it may look for it. */
const BANK = 0.8;
const SETBACK = 20;
/** Dry ground between two stretches of water that is too short to come down on, meters. */
const ISLET = 10;
/**
 * Meters of bridge worth building to spare the road a meter's climb close to its end: it starts at the top of a bank
 * steeper than about 1 in 6, not at the foot of it. And how far from its end that counts.
 */
const CLIMB = 6;
const APPROACH = 10;
/** Furthest a drawn line may bend away from the bridge that takes its place, meters. */
const STRAY = 2;

/** A stretch of a drawn road that is built as one: on the ground, or over water as a bridge. */
export interface Piece {
    points: Point2[];
    /** indexes of the points that only shape a curve */
    curve: Set<number>;
    bridge: Bridge | null;
}

const distance = (a: Point2, b: Point2) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const between = (a: Point2, b: Point2, t: number): Point2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** Whether the straight line a→b passes over water anywhere (sampled every meter). */
export function crossesWater(map: Heightmap, a: Point2, b: Point2): boolean {
    const steps = Math.max(1, Math.ceil(distance(a, b)));
    for (let i = 0; i <= steps; i++) if (heightAt(map, ...between(a, b, i / steps)) < 0) return true;
    return false;
}

/** The bridge that stands between two points on the ground as it is. */
export const bridgeBetween = (map: Heightmap, a: Point2, b: Point2): Bridge => ({ from: heightAt(map, ...a), to: heightAt(map, ...b) });

/** Why a bridge can't stand between two points, or "": it has to be fairly level, and clear of the ground on the way. */
export function spanProblem(map: Heightmap, a: Point2, b: Point2): string {
    const bridge = bridgeBetween(map, a, b);
    const length = distance(a, b);
    if (Math.abs(bridge.to - bridge.from) / length > MAX_TILT) return "One bank is too high above the other for a bridge";
    for (let s = 1; s < length; s += 2)
        if (heightAt(map, ...between(a, b, s / length)) > deckHeight(bridge, s / length) + 0.05) return "The ground is in the way of a bridge here";
    return "";
}

/**
 * Cut a road's centerline into what runs on the ground and the bridges it needs, each from dry ground to dry ground
 * and as short as it can be without the road running steeply down to it. With a `problem`, saying why it can't be bridged, there are no pieces.
 */
export function splitAtWater(map: Heightmap, points: readonly Point2[], curve: ReadonlySet<number>): { pieces: Piece[]; problem: string } {
    if (!points.some((p, i) => i > 0 && crossesWater(map, points[i - 1]!, p))) return { pieces: [{ points: [...points], curve: new Set(curve), bridge: null }], problem: "" };

    /** meters along the line to each of its points */
    const reached = [0];
    for (let i = 1; i < points.length; i++) reached.push(reached[i - 1]! + distance(points[i - 1]!, points[i]!));
    const total = reached.at(-1)!;
    const at = (s: number): Point2 => {
        const i = Math.max(1, reached.findIndex((r) => r >= s));
        const [from, to] = [reached[i - 1]!, reached[i]!];
        return to > from ? between(points[i - 1]!, points[i]!, (s - from) / (to - from)) : points[i]!;
    };

    // A place about every meter, both ends included.
    const count = Math.max(1, Math.ceil(total));
    const places = Array.from({ length: count + 1 }, (_, n): Point2 => (n === 0 ? points[0]! : n === count ? points.at(-1)! : at((n * total) / count)));
    const heights = places.map((p) => heightAt(map, ...p));
    const wet: [number, number][] = [];
    for (const [n, h] of heights.entries()) {
        if (h >= 0) continue;
        const last = wet.at(-1);
        if (last && n - last[1] <= ISLET) last[1] = n;
        else wet.push([n, n]);
    }

    const refuse = (problem: string) => ({ pieces: [], problem });
    const pieces: Piece[] = [];
    const ground = (from: number, to: number) => {
        if (to <= from) return;
        const [s0, s1] = [(from * total) / count, (to * total) / count];
        const piece: Piece = { points: [places[from]!], curve: new Set(), bridge: null };
        for (const [i, p] of points.entries()) {
            if (reached[i]! <= s0 + 1e-6 || reached[i]! >= s1 - 1e-6) continue;
            if (curve.has(i)) piece.curve.add(piece.points.length);
            piece.points.push(p);
        }
        piece.points.push(places[to]!);
        pieces.push(piece);
    };

    let done = 0;
    for (const [w, [first, last]] of wet.entries()) {
        const until = wet[w + 1]?.[0] ?? count + 1;
        const starts: number[] = [];
        for (let n = first - 1; n >= Math.max(done, first - SETBACK); n--) if (heights[n]! >= BANK) starts.push(n);
        const ends: number[] = [];
        for (let n = last + 1; n < until && n <= last + SETBACK; n++) if (heights[n]! >= BANK) ends.push(n);
        if (!starts.length || !ends.length) return refuse("Too close to the water for a bridge: go further up the bank");
        /** meters the road climbs on its way from an end of the bridge, `way` along the line */
        const climb = (n: number, way: 1 | -1) => {
            let top = heights[n]!;
            for (let k = 1; k <= APPROACH; k++) top = Math.max(top, heights[n + k * way] ?? top);
            return top - heights[n]!;
        };
        const before = new Map(starts.map((n) => [n, n - CLIMB * climb(n, -1)]));
        const after = new Map(ends.map((n) => [n, n + CLIMB * climb(n, 1)]));
        const cost = ([from, to]: readonly [number, number]) => after.get(to)! - before.get(from)!;
        const pairs = starts.flatMap((from) => ends.map((to) => [from, to] as const)).sort((p, q) => cost(p) - cost(q));
        const short = pairs.filter(([from, to]) => distance(places[from]!, places[to]!) <= LONGEST_BRIDGE);
        if (!short.length) return refuse(`Too far for a bridge: it can be ${LONGEST_BRIDGE} m long at most`);
        const found = short.find(([from, to]) => !spanProblem(map, places[from]!, places[to]!));
        if (!found) return refuse(spanProblem(map, places[short[0]![0]]!, places[short[0]![1]]!));
        const [from, to] = found;
        const [a, b] = [places[from]!, places[to]!];
        const strays = places.slice(from, to).some(([x, z]) => closestOnSegment(x, z, { x: a[0], z: a[1] }, { x: b[0], z: b[1] }).distance > STRAY);
        if (strays) return refuse("Bridges are straight: cross the water in a straight line");
        ground(done, from);
        pieces.push({ points: [a, b], curve: new Set(), bridge: bridgeBetween(map, a, b) });
        done = to;
    }
    ground(done, count);
    return { pieces, problem: "" };
}

/** Put pieces drawn one after another together: ground that runs on is one road. */
export function joinPieces(pieces: readonly Piece[]): Piece[] {
    const out: Piece[] = [];
    for (const piece of pieces) {
        const last = out.at(-1);
        if (last && !last.bridge && !piece.bridge) {
            const offset = last.points.length - 1;
            for (const i of piece.curve) last.curve.add(offset + i);
            last.points.push(...piece.points.slice(1));
        } else out.push({ ...piece, points: [...piece.points], curve: new Set(piece.curve) });
    }
    return out;
}
