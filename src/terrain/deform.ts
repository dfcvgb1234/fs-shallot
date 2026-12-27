import { RESOLUTION } from "./generate";

/** The terrain tools. `raise` lowers instead while Shift is held. */
export type TerrainTool = "flatten" | "raise" | "smooth";
export const TERRAIN_TOOLS: readonly TerrainTool[] = ["flatten", "raise", "smooth"];

export interface Brush {
    /** meters from the center to where the brush stops having any effect */
    radius: number;
    /** 0 to 1 */
    strength: number;
}

/**
 * Brush radii that make sense on a map of `size` m. The heightmap has the same number of samples at every map
 * size, so on a large map a small brush would fall between them and do nothing.
 */
export function brushRadii(size: number): [min: number, max: number] {
    const cell = size / (RESOLUTION - 1);
    return [Math.max(2, cell * 3), Math.max(40, cell * 15)];
}
export const DEFAULT_BRUSH: Brush = { radius: 20, strength: 0.5 };

/** Edited ground stays within these heights, in meters: beyond anything the generator makes, so edits never cut a mountain down. */
export const DEFORM_RANGE: [min: number, max: number] = [-150, 1000];

/** Share of the radius at full strength; the rest fades out smoothly. */
export const BRUSH_CORE = 0.45;
/** Meters per second that raise/lower moves the ground at full strength, at the brush's core. */
const RAISE_RATE = 5;
/** How quickly flatten and smooth pull the ground toward their target at full strength (1/s). */
const PULL_RATE = 10;
/** How quickly the rim of a raise or flatten stroke is smoothed (1/s), whatever the strength. */
const RIM_SMOOTHING = 6;

/** A rectangle of heightmap samples, inclusive: [i0, j0, i1, j1] (i along x, j along z). */
export type SampleRect = [number, number, number, number];

/**
 * How much of the brush applies at `distance` m from its center. Flatten works at full strength across a
 * core (`BRUSH_CORE` of the radius) and eases to 0 at the radius, so it leaves a level pad; raise/lower and
 * smooth use a rounded bell, so they shape hills and hollows rather than mesas and pits.
 */
export function brushWeight(distance: number, radius: number, tool: TerrainTool = "flatten"): number {
    const d = distance / radius;
    if (d >= 1) return 0;
    if (tool !== "flatten") return 0.5 + 0.5 * Math.cos(Math.PI * d);
    if (d <= BRUSH_CORE) return 1;
    const t = (d - BRUSH_CORE) / (1 - BRUSH_CORE);
    return 1 - t * t * (3 - 2 * t);
}

/** The samples a brush at (x, z) can touch, or null if it is off the map. */
export function brushRect(size: number, x: number, z: number, radius: number, pad = 0): SampleRect | null {
    const cells = RESOLUTION - 1;
    const toIndex = (v: number) => (v / size + 0.5) * cells;
    const i0 = Math.max(0, Math.floor(toIndex(x - radius)) - pad);
    const i1 = Math.min(cells, Math.ceil(toIndex(x + radius)) + pad);
    const j0 = Math.max(0, Math.floor(toIndex(z - radius)) - pad);
    const j1 = Math.min(cells, Math.ceil(toIndex(z + radius)) + pad);
    return i0 > i1 || j0 > j1 ? null : [i0, j0, i1, j1];
}

export interface Stroke {
    tool: TerrainTool;
    /** raise only: lower instead */
    lower?: boolean;
    /** flatten only: the height to flatten to */
    target?: number;
    /**
     * flatten only: the heights when the stroke began, and the strongest brush weight each sample has had
     * since (start at 0). Each sample levels toward a blend of its starting height and the target by that
     * weight, so the rim stays a smooth ramp however long the button is held. See `startStroke`.
     */
    start?: Float32Array;
    reach?: Float32Array;
}

/** Stroke state for flatten: the heights now, and no brush weight yet. */
export function startStroke(heights: Float32Array, tool: TerrainTool, target = 0): Stroke {
    return tool === "flatten"
        ? { tool, target, start: new Float32Array(heights), reach: new Float32Array(heights.length) }
        : { tool };
}

/**
 * Apply a brush for `dt` seconds to `heights` (the final ground, RESOLUTION² row-major over a `size` m map)
 * and record the change in `offsets`, the deformation layer over `base`: heights = base + offsets.
 * Raise and flatten also smooth the rim of the brush, so their edges blend into the ground around them.
 * `share` holds the brush back at a ground point, from 1 (not at all) to 0. Returns the samples changed, or null
 * if the brush is off the map.
 */
export function applyBrush(
    heights: Float32Array,
    base: Float32Array,
    offsets: Float32Array,
    size: number,
    at: readonly [number, number],
    brush: Brush,
    stroke: Stroke,
    dt: number,
    share: (x: number, z: number) => number = () => 1,
): SampleRect | null {
    const rect = brushRect(size, at[0], at[1], brush.radius);
    if (!rect) return null;
    const [i0, j0, i1, j1] = rect;
    const n = RESOLUTION;
    const cell = size / (n - 1);
    const strength = Math.max(0, Math.min(1, brush.strength));
    const weight = (i: number, j: number) => {
        const [x, z] = [i * cell - size / 2, j * cell - size / 2];
        const w = brushWeight(Math.hypot(x - at[0], z - at[1]), brush.radius, stroke.tool);
        return w > 0 ? w * share(x, z) : 0;
    };

    if (stroke.tool === "raise") {
        const step = RAISE_RATE * strength * dt * (stroke.lower ? -1 : 1);
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                const w = weight(i, j);
                if (w > 0) heights[j * n + i] = heights[j * n + i]! + step * w;
            }
    } else if (stroke.tool === "flatten") {
        const target = stroke.target ?? 0;
        const pull = 1 - Math.exp(-PULL_RATE * strength * dt);
        for (let j = j0; j <= j1; j++)
            for (let i = i0; i <= i1; i++) {
                let w = weight(i, j);
                if (w <= 0) continue;
                const k = j * n + i;
                let goal = target;
                if (stroke.start && stroke.reach) {
                    w = stroke.reach[k] = Math.max(stroke.reach[k]!, w);
                    goal = stroke.start[k]! + (target - stroke.start[k]!) * w;
                    heights[k] = heights[k]! + (goal - heights[k]!) * pull;
                } else heights[k] = heights[k]! + (goal - heights[k]!) * pull * w;
            }
    } else {
        smooth(heights, size, rect, (i, j) => 1 - Math.exp(-PULL_RATE * strength * weight(i, j) * dt));
    }
    if (stroke.tool !== "smooth") {
        // The rim, where the brush fades out: smooth it, so no ridge or step shows where the edit ends.
        smooth(heights, size, rect, (i, j) => {
            const w = weight(i, j);
            return 1 - Math.exp(-RIM_SMOOTHING * 4 * w * (1 - w) * dt);
        });
    }

    const [low, high] = DEFORM_RANGE;
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const k = j * n + i;
            const h = Math.max(low, Math.min(high, heights[k]!));
            heights[k] = h;
            offsets[k] = h - base[k]!;
        }
    return rect;
}

/**
 * Pull each sample in `rect` toward the mean of its neighbours within about 1.5 m, by `amount(i, j)`
 * (0 keeps it, 1 replaces it). Reads a copy, so the result does not depend on the order samples are visited.
 */
export function smooth(
    heights: Float32Array,
    size: number,
    rect: SampleRect,
    amount: (i: number, j: number) => number,
): void {
    const n = RESOLUTION;
    const cell = size / (n - 1);
    const reach = Math.max(1, Math.min(4, Math.round(1.5 / cell)));
    const [i0, j0, i1, j1] = rect;
    // Copy the rectangle and a border of `reach` samples, clamped to the map.
    const x0 = Math.max(0, i0 - reach);
    const x1 = Math.min(n - 1, i1 + reach);
    const z0 = Math.max(0, j0 - reach);
    const z1 = Math.min(n - 1, j1 + reach);
    const w = x1 - x0 + 1;
    const copy = new Float32Array(w * (z1 - z0 + 1));
    for (let j = z0; j <= z1; j++) copy.set(heights.subarray(j * n + x0, j * n + x1 + 1), (j - z0) * w);
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const a = amount(i, j);
            if (a <= 0) continue;
            let sum = 0;
            let count = 0;
            for (let v = Math.max(z0, j - reach); v <= Math.min(z1, j + reach); v++)
                for (let u = Math.max(x0, i - reach); u <= Math.min(x1, i + reach); u++) {
                    sum += copy[(v - z0) * w + (u - x0)]!;
                    count++;
                }
            const k = j * n + i;
            heights[k] = heights[k]! + (sum / count - heights[k]!) * Math.min(1, a);
        }
}

/** Lowest and highest of `heights`. */
export function heightRange(heights: Float32Array): [number, number] {
    let min = Infinity;
    let max = -Infinity;
    for (const h of heights) {
        if (h < min) min = h;
        if (h > max) max = h;
    }
    return [min, max];
}
