import { Perlin } from "./noise";

/** Samples per side of the heightmap (power of two plus one, so cells = 256). */
export const RESOLUTION = 257;
/** World size of the terrain, in meters, centered on the origin. */
export const WORLD_SIZE = 256;
/** Height of the highest peak, in meters. */
export const MAX_HEIGHT = 48;

/**
 * Height bands, as fractions of MAX_HEIGHT. The shader blends between them, so
 * these are band *centers of transition*, not hard cuts.
 */
export const BANDS = {
    sea: 0.14,
    sand: 0.18,
    grass: 0.5,
    stone: 0.72,
} as const;

export const SEA_LEVEL = BANDS.sea * MAX_HEIGHT;

export interface Heightmap {
    seed: number;
    /** Row-major heights in meters, RESOLUTION × RESOLUTION; row index is z, column is x. */
    heights: Float32Array;
}

/** Generate an island-ish heightmap from seeded Perlin fBm, normalized to [0, MAX_HEIGHT]. */
export function generateHeightmap(seed: number): Heightmap {
    const perlin = new Perlin(seed);
    const n = RESOLUTION;
    const heights = new Float32Array(n * n);
    let min = Infinity;
    let max = -Infinity;
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            const u = i / (n - 1);
            const v = j / (n - 1);
            // Base continents, plus ridged noise that only shows up where the base is high.
            const base = perlin.fbm(u * 3.2 + 11.3, v * 3.2 - 7.1, 6, 2, 0.45);
            const ridge = 1 - Math.abs(perlin.fbm(u * 5.5 - 3.7, v * 5.5 + 19.2, 5, 2.1, 0.5) * 2);
            const mountains = Math.max(0, base) * ridge * ridge;
            let h = base + 0.9 * mountains;
            // Island falloff: push the map edges down below the sea.
            const dx = u * 2 - 1;
            const dz = v * 2 - 1;
            const edge = Math.max(Math.abs(dx), Math.abs(dz));
            const radial = Math.hypot(dx, dz) * 0.7 + edge * 0.3;
            h -= Math.max(0, radial - 0.62) * 1.8;
            heights[j * n + i] = h;
            // Track the stored (float32) value, so normalizing below never goes negative.
            const stored = heights[j * n + i]!;
            if (stored < min) min = stored;
            if (stored > max) max = stored;
        }
    }
    const range = max - min || 1;
    for (let k = 0; k < heights.length; k++) {
        const t = Math.max(0, Math.min(1, (heights[k]! - min) / range));
        // Redistribute: flatter lowlands, sharper peaks.
        heights[k] = Math.pow(t, 1.9) * MAX_HEIGHT;
    }
    return { seed, heights };
}

/** Bilinear terrain height at world (x, z); clamps outside the map. */
export function heightAt(map: Heightmap, x: number, z: number): number {
    const n = RESOLUTION;
    const fu = Math.max(0, Math.min(n - 1.0001, (x / WORLD_SIZE + 0.5) * (n - 1)));
    const fv = Math.max(0, Math.min(n - 1.0001, (z / WORLD_SIZE + 0.5) * (n - 1)));
    const i = Math.floor(fu);
    const j = Math.floor(fv);
    const tx = fu - i;
    const tz = fv - j;
    const h = map.heights;
    const a = h[j * n + i]!;
    const b = h[j * n + i + 1]!;
    const c = h[(j + 1) * n + i]!;
    const d = h[(j + 1) * n + i + 1]!;
    return (1 - tz) * ((1 - tx) * a + tx * b) + tz * ((1 - tx) * c + tx * d);
}

/**
 * A flat grid matching the heightmap's samples, in Shallot's `px py pz u  nx ny nz v` layout.
 * The terrain material lifts each vertex to its height on the GPU, so regenerating the
 * world only rewrites the heightmap texture.
 */
export function terrainGrid(): { vertices: Float32Array; indices: Uint32Array } {
    const n = RESOLUTION;
    const cells = n - 1;
    const vertices = new Float32Array(n * n * 8);
    const indices = new Uint32Array(cells * cells * 6);
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            const u = i / cells;
            const v = j / cells;
            vertices.set(
                [(u - 0.5) * WORLD_SIZE, 0, (v - 0.5) * WORLD_SIZE, u, 0, 1, 0, v],
                (j * n + i) * 8,
            );
        }
    }
    let k = 0;
    for (let j = 0; j < cells; j++) {
        for (let i = 0; i < cells; i++) {
            const a = j * n + i;
            const b = a + n;
            // Counter-clockwise seen from above (+y).
            indices.set([a, b, a + 1, a + 1, b, b + 1], k);
            k += 6;
        }
    }
    return { vertices, indices };
}
