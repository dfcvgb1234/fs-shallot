import { expect, test } from "bun:test";
import type { Point2 } from "../fields/geometry";
import { DEFAULT_SETTINGS, type Heightmap, RESOLUTION } from "../terrain/generate";
import { joinPieces, LONGEST_BRIDGE, spanProblem, splitAtWater } from "./crossing";
import { arcTo } from "./curve";

const SIZE = 1024;
/** Ground that only changes from west to east, as high as `height` says. */
function ground(height: (x: number) => number): Heightmap {
    const heights = new Float32Array(RESOLUTION * RESOLUTION);
    for (let k = 0; k < heights.length; k++) heights[k] = height(((k % RESOLUTION) / (RESOLUTION - 1) - 0.5) * SIZE);
    return { settings: { ...DEFAULT_SETTINGS, size: SIZE }, heights, min: -4, max: 20 } as unknown as Heightmap;
}
/** Level ground with rivers `width` m wide, running north, at the given places. */
const rivers = (width: number, ...at: number[]) => ground((x) => (at.some((r) => Math.abs(x - r) < width / 2) ? -4 : 2));
const split = (map: Heightmap, ...points: Point2[]) => splitAtWater(map, points, new Set());
const kinds = ({ pieces }: ReturnType<typeof split>) => pieces.map((p) => (p.bridge ? "bridge" : "road"));
const span = (points: readonly Point2[]) => Math.hypot(points.at(-1)![0] - points[0]![0], points.at(-1)![1] - points[0]![1]);

test("a road stays whole on dry ground, and gets a bridge for each river it crosses", () => {
    const map = rivers(40, 0, 200);
    expect(split(map, [-200, 5], [-100, 5], [-60, 50])).toEqual({ pieces: [{ points: [[-200, 5], [-100, 5], [-60, 50]], curve: new Set(), bridge: null }], problem: "" });

    const both = split(map, [-100, 5], [100, 5], [300, 5]);
    expect(both.problem).toBe("");
    expect(kinds(both)).toEqual(["road", "bridge", "road", "bridge", "road"]);
    // End to end, no longer than they need to be, and the clicked point between them is still there.
    for (const [i, { points }] of both.pieces.entries()) if (i) expect(points[0]).toEqual(both.pieces[i - 1]!.points.at(-1)!);
    expect(both.pieces[2]!.points).toContainEqual([100, 5]);
    for (const { points, bridge } of both.pieces) {
        if (!bridge) continue;
        expect(span(points)).toBeGreaterThan(39);
        expect(span(points)).toBeLessThan(45);
        expect(bridge.from).toBeCloseTo(2);
    }
    // From bank to bank there is nothing but bridge.
    expect(kinds(split(map, [-20.6, 0], [20.6, 0]))).toEqual(["bridge"]);
});

test("a bridge starts at the top of a steep bank, and close to the water on a gentle one", () => {
    const bank = (grade: number) => ground((x) => (Math.abs(x) < 15 ? -4 : Math.min(5, (Math.abs(x) - 15) * grade)));
    const length = (map: Heightmap) => {
        const { pieces, problem } = split(map, [-100, 0], [100, 0]);
        expect(problem).toBe("");
        return span(pieces[1]!.points);
    };
    // 5 m up over 10 m on either side.
    expect(length(bank(0.5))).toBeGreaterThan(46);
    expect(length(bank(0.1))).toBeLessThan(52);
    expect(length(bank(0.1))).toBeGreaterThan(44);
});

test("a bridge is refused where it can't stand, with the reason", () => {
    const why = (map: Heightmap, ...points: Point2[]) => {
        const { pieces, problem } = split(map, ...points);
        expect(pieces).toHaveLength(problem ? 0 : 3);
        return problem;
    };
    expect(why(rivers(LONGEST_BRIDGE - 5, 0), [-150, 0], [150, 0])).toBe("");
    expect(why(rivers(LONGEST_BRIDGE + 5, 0), [-150, 0], [150, 0])).toContain("Too far");
    // The other side is 8 m up.
    expect(why(ground((x) => (Math.abs(x) < 20 ? -4 : x < 0 ? 2 : 10)), [-150, 0], [150, 0])).toContain("too high");
    // Hardly out of the water for as far as it looks.
    expect(why(ground((x) => (Math.abs(x) < 20 ? -4 : Math.abs(x) < 60 ? 0.3 : 2)), [-150, 0], [150, 0])).toContain("Too close to the water");
    // Turning on the way over.
    const { path } = arcTo([-60, 0], [0, 1], [60, 0])!;
    expect(splitAtWater(rivers(60, 0), path, new Set(path.slice(2).map((_, i) => i + 1))).problem).toContain("straight");
    expect(spanProblem(ground((x) => (Math.abs(x) < 5 ? 6 : 2)), [-30, 0], [30, 0])).toContain("in the way");
});

test("the points that shape a curve still do so on either side of a bridge", () => {
    const map = rivers(20, 100);
    // A curve on the west bank that goes straight on over the river, then another road point.
    const { path } = arcTo([-60, -60], [0, 1], [0, 0])!;
    const curve = new Set(path.slice(2).map((_, i) => i + 1));
    const { pieces, problem } = splitAtWater(map, [...path, [150, 0], [200, 30]], curve);
    expect(problem).toBe("");
    expect(pieces.map((p) => p.bridge !== null)).toEqual([false, true, false]);
    expect(pieces[0]!.curve).toEqual(curve);
    expect(pieces[2]!.curve.size).toBe(0);
    expect(pieces[2]!.points.slice(1)).toEqual([[150, 0], [200, 30]]);
    // Two stretches drawn one after the other are one road again, with the clicked point between them.
    const [one] = joinPieces([{ points: path, curve, bridge: null }, { points: path, curve, bridge: null }]);
    expect(one!.points).toHaveLength(path.length * 2 - 1);
    expect(one!.curve.has(path.length - 1)).toBe(false);
    expect(one!.curve.has(path.length)).toBe(true);
    expect(one!.curve.size).toBe(curve.size * 2);
});
