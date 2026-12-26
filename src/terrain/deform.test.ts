import { expect, test } from "bun:test";
import { applyBrush, BRUSH_CORE, brushRadii, brushWeight, DEFORM_RANGE, type Stroke, startStroke } from "./deform";
import { MAP_SIZES, RESOLUTION } from "./generate";

const SIZE = 512; // half a meter between samples
const N = RESOLUTION;
const CELL = SIZE / (N - 1);
const index = (x: number, z: number) => Math.round((z / SIZE + 0.5) * (N - 1)) * N + Math.round((x / SIZE + 0.5) * (N - 1));

/** A map of `base` heights, its working copy and an empty deformation layer. */
function ground(base: (x: number, z: number) => number) {
    const heights = new Float32Array(N * N);
    for (let j = 0; j < N; j++)
        for (let i = 0; i < N; i++) heights[j * N + i] = base(i * CELL - SIZE / 2, j * CELL - SIZE / 2);
    return { base: new Float32Array(heights), heights, offsets: new Float32Array(N * N) };
}

function hold(g: ReturnType<typeof ground>, at: [number, number], stroke: Stroke, seconds: number, radius = 10) {
    for (let t = 0; t < seconds; t += 1 / 60)
        applyBrush(g.heights, g.base, g.offsets, SIZE, at, { radius, strength: 0.5 }, stroke, 1 / 60);
}

/** The steepest step between neighbouring samples along a line through (x, z), in meters per meter. */
function steepest(heights: Float32Array, z: number, from: number, to: number): number {
    let worst = 0;
    for (let x = from; x < to; x += CELL)
        worst = Math.max(worst, Math.abs(heights[index(x + CELL, z)]! - heights[index(x, z)]!) / CELL);
    return worst;
}

test("flatten's brush is full strength in its core; the others are a bell; all fade smoothly to nothing", () => {
    expect(brushWeight(0, 10, "raise")).toBe(1);
    expect(brushWeight(5, 10, "raise")).toBeCloseTo(0.5);
    expect(brushWeight(10, 10, "smooth")).toBeCloseTo(0);
    for (let d = 0; d < 10; d += 0.5) expect(brushWeight(d + 0.5, 10, "raise")).toBeLessThan(brushWeight(d, 10, "raise"));
    expect(brushWeight(0, 10)).toBe(1);
    expect(brushWeight(10 * BRUSH_CORE, 10)).toBe(1);
    expect(brushWeight(10, 10)).toBe(0);
    expect(brushWeight(12, 10)).toBe(0);
    let previous = 1;
    for (let d = 0; d <= 10; d += 0.1) {
        const w = brushWeight(d, 10);
        expect(w).toBeLessThanOrEqual(previous + 1e-9);
        // No jumps: a smoothstep falls at most 1.5 / (fade width) per meter.
        expect(previous - w).toBeLessThan((1.5 / (10 * (1 - BRUSH_CORE))) * 0.1 + 1e-9);
        previous = w;
    }
});

test("raise lifts a mound with soft edges; Shift lowers; the layer holds the difference from the base", () => {
    const g = ground(() => 4);
    hold(g, [0, 0], { tool: "raise" }, 2);
    const top = g.heights[index(0, 0)]!;
    expect(top).toBeGreaterThan(6);
    // Untouched past the radius.
    expect(g.heights[index(12, 0)]).toBe(4);
    expect(g.offsets[index(12, 0)]).toBe(0);
    // Every sample is base + offset.
    for (const k of [index(0, 0), index(5, 3), index(-7, 2)]) expect(g.heights[k]).toBeCloseTo(g.base[k]! + g.offsets[k]!, 5);
    // No cliff at the edge of the mound.
    expect(steepest(g.heights, 0, -14, 14)).toBeLessThan(1.2);

    hold(g, [0, 0], { tool: "raise", lower: true }, 4);
    expect(g.heights[index(0, 0)]).toBeLessThan(2);
    expect(g.offsets[index(0, 0)]).toBeLessThan(-2);
});

test("flatten levels a slope to the target height, blending into the slope at the rim", () => {
    // A slope rising 0.5 m per meter along x.
    const g = ground((x) => 10 + x * 0.5);
    hold(g, [0, 0], startStroke(g.heights, "flatten", 10), 6);
    for (const x of [-3, 0, 3]) expect(g.heights[index(x, 0)]).toBeCloseTo(10, 1);
    // Outside the brush the slope is as it was.
    expect(g.heights[index(14, 0)]).toBeCloseTo(17, 5);
    // However long it is held, the pad joins the slope in a ramp, not a step: the slope's 5 m rise over
    // the brush is taken up across the fading rim (5.5 m), never in one jump.
    expect(steepest(g.heights, 0, -14, 14)).toBeLessThan(1.5);

    // Dragged along, the stroke flattens a strip at the same height, without undoing what it levelled.
    const strip = ground((x) => 10 + x * 0.5);
    const stroke = startStroke(strip.heights, "flatten", 10);
    for (let x = -20; x <= 20; x += 0.5) hold(strip, [x, 0], stroke, 0.1);
    hold(strip, [20, 0], stroke, 2);
    for (const x of [-20, -10, 0, 10, 20]) expect(strip.heights[index(x, 0)]).toBeCloseTo(10, 0);
});

test("smooth wears a spike down and a step into a ramp", () => {
    const g = ground((x, z) => (Math.abs(x) < 1 && Math.abs(z) < 1 ? 14 : 4));
    hold(g, [0, 0], { tool: "smooth" }, 1);
    expect(g.heights[index(0, 0)]).toBeLessThan(6);

    const step = ground((x) => (x < 0 ? 4 : 8));
    expect(steepest(step.heights, 0, -6, 6)).toBeGreaterThan(5);
    hold(step, [0, 0], { tool: "smooth" }, 3);
    expect(steepest(step.heights, 0, -6, 6)).toBeLessThan(1.5);
    // Far from the brush, both sides keep their heights.
    expect(step.heights[index(-20, 0)]).toBe(4);
    expect(step.heights[index(20, 0)]).toBe(8);
});

test("edits stay within the allowed height range and off-map brushes do nothing", () => {
    const g = ground(() => DEFORM_RANGE[1] - 20);
    hold(g, [0, 0], { tool: "raise" }, 12);
    expect(g.heights[index(0, 0)]).toBe(DEFORM_RANGE[1]);
    const before = new Float32Array(g.heights);
    expect(applyBrush(g.heights, g.base, g.offsets, SIZE, [500, 500], { radius: 10, strength: 1 }, { tool: "raise" }, 1)).toBeNull();
    expect(g.heights).toEqual(before);
});

test("the smallest brush still levels ground on every map size", () => {
    for (const size of MAP_SIZES) {
        const cell = size / (N - 1);
        const [radius] = brushRadii(size);
        const heights = new Float32Array(N * N);
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) heights[j * N + i] = (i - (N - 1) / 2) * cell * 0.2 + 300;
        const base = new Float32Array(heights);
        const stroke = startStroke(heights, "flatten", 300);
        // Between samples, where a brush reaches the fewest.
        const at = [cell / 2, cell / 2] as const;
        for (let t = 0; t < 120; t++) applyBrush(heights, base, new Float32Array(N * N), size, at, { radius, strength: 1 }, stroke, 1 / 60);
        const k = ((N - 1) / 2) * N + (N - 1) / 2;
        for (const near of [k, k + 1, k + N, k + N + 1]) expect(Math.abs(heights[near]! - 300)).toBeLessThan(0.05 * cell);
    }
});
