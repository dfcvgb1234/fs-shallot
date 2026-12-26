import { Perlin } from "./noise";

/** Samples per side of the heightmap; the terrain grid has RESOLUTION - 1 cells per side at any map size. */
export const RESOLUTION = 1025;
/** Side lengths a map can have, in meters. The ground grid's pages (see `./ground`) need multiples of 64. */
export const MAP_SIZES = [1024, 2048, 4096, 8192] as const;
/** Water surface height, in meters. Heights are absolute: everything below this is under water. */
export const SEA_LEVEL = 0;
/** Height of open plains above the water, in meters: the level the land layer varies around. */
export const PLAINS_LEVEL = 12;

/**
 * Every knob of the generator. Each noise layer samples its own region of the noise field,
 * so changing one layer leaves the others where they were. Lengths and heights are in meters.
 */
export interface TerrainSettings {
    seed: number;
    /** side length of the square map */
    size: number;

    /** Land: the broad rolling shape of the ground. */
    landScale: number;
    landHeight: number;
    /** 0 = untouched land layer, 1 = pressed almost flat (good farmland) */
    flatness: number;

    /** Hills: medium bumps on top of the land. */
    hillScale: number;
    hillHeight: number;

    /** Mountains: ridged peaks, placed by their own mask noise. */
    mountainCoverage: number;
    mountainScale: number;
    mountainHeight: number;
    /** 0 = rounded massifs, 1 = sharp ridges */
    ridgeSharpness: number;

    /** Lakes: basins cut below the water line, placed by their own mask noise. */
    lakeCoverage: number;
    lakeScale: number;
    lakeDepth: number;

    /** Rivers: winding channels along the zero line of a noise field. */
    riverWidth: number;
    riverScale: number;
    riverDepth: number;

    /** Fine roughness everywhere. */
    detail: number;
    /** 0 = land runs off the map edge, 1 = the map is an island ringed by sea */
    coast: number;

    /** Surfaces: where sand turns to grass, grass to rock, and rock to snow, in meters above the water. */
    beachHeight: number;
    rockLine: number;
    snowLine: number;
}

export const DEFAULT_SETTINGS: TerrainSettings = {
    seed: 1,
    size: 4096,
    landScale: 1400,
    landHeight: 14,
    flatness: 0.7,
    hillScale: 380,
    hillHeight: 5,
    mountainCoverage: 0.22,
    mountainScale: 1500,
    mountainHeight: 280,
    ridgeSharpness: 0.5,
    lakeCoverage: 0.08,
    lakeScale: 600,
    lakeDepth: 8,
    riverWidth: 0.3,
    riverScale: 1500,
    riverDepth: 4,
    detail: 0.3,
    coast: 0.3,
    beachHeight: 2.5,
    rockLine: 110,
    snowLine: 220,
};

/** Named starting points for the controls; they leave seed, size and surfaces alone. */
export const PRESETS: Record<string, Partial<TerrainSettings>> = {
    Farmland: {
        landScale: 1400,
        landHeight: 12,
        flatness: 0.85,
        hillScale: 380,
        hillHeight: 3,
        mountainCoverage: 0.08,
        mountainScale: 1100,
        mountainHeight: 180,
        ridgeSharpness: 0.4,
        lakeCoverage: 0.05,
        lakeScale: 500,
        lakeDepth: 7,
        riverWidth: 0.25,
        riverScale: 1500,
        riverDepth: 4,
        detail: 0.2,
        coast: 0.15,
    },
    Balanced: {
        landScale: DEFAULT_SETTINGS.landScale,
        landHeight: DEFAULT_SETTINGS.landHeight,
        flatness: DEFAULT_SETTINGS.flatness,
        hillScale: DEFAULT_SETTINGS.hillScale,
        hillHeight: DEFAULT_SETTINGS.hillHeight,
        mountainCoverage: DEFAULT_SETTINGS.mountainCoverage,
        mountainScale: DEFAULT_SETTINGS.mountainScale,
        mountainHeight: DEFAULT_SETTINGS.mountainHeight,
        ridgeSharpness: DEFAULT_SETTINGS.ridgeSharpness,
        lakeCoverage: DEFAULT_SETTINGS.lakeCoverage,
        lakeScale: DEFAULT_SETTINGS.lakeScale,
        lakeDepth: DEFAULT_SETTINGS.lakeDepth,
        riverWidth: DEFAULT_SETTINGS.riverWidth,
        riverScale: DEFAULT_SETTINGS.riverScale,
        riverDepth: DEFAULT_SETTINGS.riverDepth,
        detail: DEFAULT_SETTINGS.detail,
        coast: DEFAULT_SETTINGS.coast,
    },
    Highlands: {
        landScale: 1200,
        landHeight: 26,
        flatness: 0.4,
        hillScale: 340,
        hillHeight: 13,
        mountainCoverage: 0.5,
        mountainScale: 2000,
        mountainHeight: 420,
        ridgeSharpness: 0.75,
        lakeCoverage: 0.08,
        lakeScale: 550,
        lakeDepth: 10,
        riverWidth: 0.25,
        riverScale: 1300,
        riverDepth: 5,
        detail: 0.6,
        coast: 0.4,
    },
    "Lake district": {
        landScale: 1400,
        landHeight: 14,
        flatness: 0.6,
        hillScale: 380,
        hillHeight: 8,
        mountainCoverage: 0.15,
        mountainScale: 1100,
        mountainHeight: 220,
        ridgeSharpness: 0.5,
        lakeCoverage: 0.25,
        lakeScale: 480,
        lakeDepth: 12,
        riverWidth: 0.45,
        riverScale: 1200,
        riverDepth: 5,
        detail: 0.3,
        coast: 0.1,
    },
    Archipelago: {
        landScale: 800,
        landHeight: 36,
        flatness: 0.2,
        hillScale: 300,
        hillHeight: 8,
        mountainCoverage: 0.18,
        mountainScale: 900,
        mountainHeight: 220,
        ridgeSharpness: 0.5,
        lakeCoverage: 0.32,
        lakeScale: 420,
        lakeDepth: 20,
        riverWidth: 0.1,
        riverScale: 1200,
        riverDepth: 5,
        detail: 0.3,
        coast: 0.9,
    },
};

export interface Heightmap {
    settings: TerrainSettings;
    /** Row-major heights in meters, RESOLUTION × RESOLUTION; row index is z, column is x. */
    heights: Float32Array;
    /** Distance in meters from each sample to the nearest water (0 under water); same layout as heights. */
    waterDistance: Float32Array;
    min: number;
    max: number;
}

/**
 * Distance to the nearest sample at or below the water line, by a two-pass chamfer transform
 * (3-4 weights, within ~8% of true distance). Samples with no water anywhere get the map diagonal.
 */
export function waterDistanceField(heights: Float32Array, size: number): Float32Array {
    const n = RESOLUTION;
    const cell = size / (n - 1);
    const far = size * 2;
    const out = new Float32Array(n * n);
    for (let k = 0; k < out.length; k++) out[k] = heights[k]! <= SEA_LEVEL ? 0 : far;
    const straight = cell;
    const diagonal = cell * Math.SQRT2;
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            const k = j * n + i;
            let d = out[k]!;
            if (i > 0) d = Math.min(d, out[k - 1]! + straight);
            if (j > 0) {
                d = Math.min(d, out[k - n]! + straight);
                if (i > 0) d = Math.min(d, out[k - n - 1]! + diagonal);
                if (i < n - 1) d = Math.min(d, out[k - n + 1]! + diagonal);
            }
            out[k] = d;
        }
    }
    for (let j = n - 1; j >= 0; j--) {
        for (let i = n - 1; i >= 0; i--) {
            const k = j * n + i;
            let d = out[k]!;
            if (i < n - 1) d = Math.min(d, out[k + 1]! + straight);
            if (j < n - 1) {
                d = Math.min(d, out[k + n]! + straight);
                if (i < n - 1) d = Math.min(d, out[k + n + 1]! + diagonal);
                if (i > 0) d = Math.min(d, out[k + n - 1]! + diagonal);
            }
            out[k] = d;
        }
    }
    return out;
}

const smoothstep = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** Perlin fBm stretched so it spans about [-1, 1] across a map (raw fBm mostly stays within ±0.35). */
const field = (noise: Perlin, x: number, z: number, octaves: number, stretch = 2.6) =>
    Math.max(-1, Math.min(1, noise.fbm(x, z, octaves) * stretch));
/** `field` remapped to [0, 1]. */
const unit = (n: number) => n * 0.5 + 0.5;

/** Mask values over the map at which each placement layer turns on, found from its coverage. */
export interface Thresholds {
    mountain: [number, number];
    lake: [number, number];
}

const mountainField = (noise: Perlin, s: TerrainSettings, x: number, z: number) => {
    const scale = s.mountainScale * 1.6;
    return noise.fbm(x / scale + 211.3, z / scale + 57.8, 3);
};
const lakeField = (noise: Perlin, s: TerrainSettings, x: number, z: number) =>
    noise.fbm(x / s.lakeScale + 301.9, z / s.lakeScale - 191.2, 3);

/**
 * Coverage sliders mean "this share of the map": sample each mask field across the map and
 * take the value at that percentile as its threshold. Mask noise clusters around zero, so a
 * fixed threshold would jump from nothing to everything over a small slider range.
 */
export function coverageThresholds(noise: Perlin, s: TerrainSettings): Thresholds {
    const n = 96;
    const mountains = new Float64Array(n * n);
    const lakes = new Float64Array(n * n);
    for (let j = 0; j < n; j++) {
        const z = ((j + 0.5) / n - 0.5) * s.size;
        for (let i = 0; i < n; i++) {
            const x = ((i + 0.5) / n - 0.5) * s.size;
            mountains[j * n + i] = mountainField(noise, s, x, z);
            lakes[j * n + i] = lakeField(noise, s, x, z);
        }
    }
    mountains.sort();
    lakes.sort();
    const at = (sorted: Float64Array, q: number) =>
        sorted[Math.max(0, Math.min(sorted.length - 1, Math.round(q * (sorted.length - 1))))]!;
    const m = 1 - s.mountainCoverage;
    const l = 1 - s.lakeCoverage;
    return {
        // Mountains rise from zero at their coverage edge, reaching full height well inside it.
        mountain: [at(mountains, m), at(mountains, Math.min(1, m + Math.max(0.12, s.mountainCoverage * 0.7))) + 1e-6],
        // Lakes are half-full at their coverage edge, with a gentle shore either side.
        lake: [at(lakes, Math.max(0, l - 0.07)), at(lakes, Math.min(1, l + 0.07)) + 1e-6],
    };
}

/** Half a river's width at `riverWidth` 1, in meters. */
const RIVER_HALF_WIDTH = 60;

/**
 * About how far a point is from the nearest river's center line, in meters. Rivers follow the zero line of a noise
 * field; dividing the field by its slope turns it into a distance, so a river keeps its width all along
 * instead of pinching off where the field is steep.
 */
function riverDistance(noise: Perlin, s: TerrainSettings, x: number, z: number): number {
    const at = (px: number, pz: number) => noise.fbm(px / s.riverScale - 503.3, pz / s.riverScale + 402.7, 3);
    const here = at(x, z);
    // Nowhere near a river: the slope never makes up for a value this large.
    if (Math.abs(here) > 0.25) return Infinity;
    const step = 4;
    const slope = Math.hypot(at(x + step, z) - here, at(x, z + step) - here) / step;
    // Where the field is nearly level the line is blurred; a floor keeps it from flooding the plain.
    return Math.abs(here) / Math.max(slope, 0.25 / s.riverScale);
}

/** Wavelength of the fine roughness, in meters: several heightmap samples, or it would alias into spikes. */
const DETAIL_SCALE = 40;

/** One sample of the layered terrain at world (x, z), in meters. */
export function sampleHeight(
    noise: Perlin,
    s: TerrainSettings,
    x: number,
    z: number,
    thresholds: Thresholds = coverageThresholds(noise, s),
): number {
    // Distance to the map edge: 0 at the center, about 1 at the edges.
    const u = (x / s.size) * 2;
    const v = (z / s.size) * 2;
    const edge = Math.max(Math.abs(u), Math.abs(v)) * 0.75 + Math.hypot(u, v) * 0.25;

    // Land: broad shape around the plains level, pressed toward it by `flatness`.
    const land = field(noise, x / s.landScale + 17.1, z / s.landScale - 3.3, 5);
    let h = PLAINS_LEVEL + s.landHeight * land * (1 - 0.9 * s.flatness);

    // Hills and fine detail.
    h += s.hillHeight * field(noise, x / s.hillScale - 41.7, z / s.hillScale + 8.9, 4);
    h += s.detail * field(noise, x / DETAIL_SCALE + 93.1, z / DETAIL_SCALE - 12.4, 2);

    // Mountains: the mask decides where, ridged or rounded noise decides the shape.
    // Squared, so mountains start as gentle foothills instead of a wall at the mask edge.
    // The coast keeps mountains back from the edge, so they slope down before the shore.
    const mountainMask =
        s.mountainCoverage > 0 && s.mountainHeight > 0
            ? smoothstep(thresholds.mountain[0], thresholds.mountain[1], mountainField(noise, s, x, z)) ** 2 *
              (1 - s.coast * smoothstep(0.45, 0.95, edge))
            : 0;
    if (mountainMask > 0) {
        const mx = x / s.mountainScale - 77.2;
        const mz = z / s.mountainScale + 133.5;
        const ridge = 1 - Math.abs(field(noise, mx, mz, 5));
        const rounded = unit(field(noise, mx, mz, 4));
        const shape = mix(rounded, ridge ** 2.2, s.ridgeSharpness);
        h += s.mountainHeight * mountainMask * (0.35 + 0.65 * shape);
    }

    // Lakes: basins where the lake mask is high.
    if (s.lakeCoverage > 0 && s.lakeDepth > 0) {
        const lake =
            smoothstep(thresholds.lake[0], thresholds.lake[1], lakeField(noise, s, x, z)) *
            (1 - mountainMask);
        h = mix(h, Math.min(h, SEA_LEVEL - s.lakeDepth), lake);
    }

    // Rivers: channels with low banks along the zero line of a noise field. They rise in the foothills:
    // carried on into the mountains they would cut slots hundreds of meters deep.
    if (s.riverWidth > 0 && s.riverDepth > 0) {
        const center = riverDistance(noise, s, x, z);
        const width = s.riverWidth * RIVER_HALF_WIDTH;
        const lowland = 1 - smoothstep(0, 0.12, mountainMask);
        // A smooth valley profile: full depth at the center line, easing up to the land.
        const channel = (1 - smoothstep(width * 0.3, width, center)) * lowland;
        const valley = (1 - smoothstep(width, width + 60, center)) * lowland;
        h = mix(h, Math.min(h, PLAINS_LEVEL - 4), valley * 0.7);
        h = mix(h, Math.min(h, SEA_LEVEL - s.riverDepth), channel);
    }

    // Coast: sink the map edges into the sea.
    if (s.coast > 0) {
        const fall = smoothstep(1 - s.coast * 0.32, 1.1, edge);
        h = mix(h, SEA_LEVEL - 15, fall);
    }
    return h;
}

/** Generate the heightmap for `settings`. Deterministic for equal settings. */
export function generateHeightmap(settings: TerrainSettings): Heightmap {
    const noise = new Perlin(settings.seed);
    const thresholds = coverageThresholds(noise, settings);
    const n = RESOLUTION;
    const heights = new Float32Array(n * n);
    let min = Infinity;
    let max = -Infinity;
    for (let j = 0; j < n; j++) {
        const z = (j / (n - 1) - 0.5) * settings.size;
        for (let i = 0; i < n; i++) {
            const x = (i / (n - 1) - 0.5) * settings.size;
            const k = j * n + i;
            heights[k] = sampleHeight(noise, settings, x, z, thresholds);
            const stored = heights[k]!;
            if (stored < min) min = stored;
            if (stored > max) max = stored;
        }
    }
    const waterDistance = waterDistanceField(heights, settings.size);
    return { settings: { ...settings }, heights, waterDistance, min, max };
}

/**
 * Terrain height at world (x, z); clamps outside the map. Interpolates over the same two triangles per cell
 * that the ground is drawn with (see `chunkGrid`), so things placed at this height stand on what is seen.
 */
export function heightAt(map: Heightmap, x: number, z: number): number {
    const n = RESOLUTION;
    const size = map.settings.size;
    const fu = Math.max(0, Math.min(n - 1.0001, (x / size + 0.5) * (n - 1)));
    const fv = Math.max(0, Math.min(n - 1.0001, (z / size + 0.5) * (n - 1)));
    const i = Math.floor(fu);
    const j = Math.floor(fv);
    const tx = fu - i;
    const tz = fv - j;
    const h = map.heights;
    const k = j * n + i;
    const b = h[k + 1]!;
    const c = h[k + n]!;
    if (tx + tz <= 1) {
        const a = h[k]!;
        return a + (b - a) * tx + (c - a) * tz;
    }
    const e = h[k + n + 1]!;
    return e + (c - e) * (1 - tx) + (b - e) * (1 - tz);
}

/**
 * Dry, gentle ground nearest the middle of the map, where a new game starts looking. Spirals out from the
 * center; falls back to the center itself.
 */
export function startPoint(map: Heightmap): [number, number] {
    const { size, beachHeight, rockLine } = map.settings;
    const limit = Math.tan((5 * Math.PI) / 180) * 80;
    for (let radius = 0; radius < size * 0.4; radius += 60) {
        const steps = Math.max(1, Math.round(radius / 12));
        for (let s = 0; s < steps; s++) {
            const angle = (s / steps) * Math.PI * 2;
            const x = Math.sin(angle) * radius;
            const z = Math.cos(angle) * radius;
            const around = [[0, 0], [80, 0], [-80, 0], [0, 80], [0, -80]].map(([dx, dz]) => heightAt(map, x + dx!, z + dz!));
            const low = Math.min(...around);
            const high = Math.max(...around);
            if (low > SEA_LEVEL + beachHeight && high < rockLine && high - low < limit) return [x, z];
        }
    }
    return [0, 0];
}

/** Share of land samples whose slope is gentle enough to farm (under ~8°), out of all land. */
export function farmableFraction(map: Heightmap): number {
    const n = RESOLUTION;
    const cell = map.settings.size / (n - 1);
    const h = map.heights;
    const limit = Math.tan((8 * Math.PI) / 180);
    let land = 0;
    let flat = 0;
    for (let j = 1; j < n - 1; j++) {
        for (let i = 1; i < n - 1; i++) {
            const k = j * n + i;
            if (h[k]! <= SEA_LEVEL + map.settings.beachHeight) continue;
            land++;
            const gx = (h[k + 1]! - h[k - 1]!) / (2 * cell);
            const gz = (h[k + n]! - h[k - n]!) / (2 * cell);
            if (Math.hypot(gx, gz) < limit && h[k]! < map.settings.rockLine) flat++;
        }
    }
    return land === 0 ? 0 : flat / land;
}

/** Share of the map at or below the water line, in [0, 1]. */
export function waterFraction(map: Heightmap): number {
    let wet = 0;
    for (const h of map.heights) if (h <= SEA_LEVEL) wet++;
    return wet / map.heights.length;
}

/** Heightmap cells per side of one ground chunk. */
export const CHUNK_CELLS = 64;
/** Ground chunks per side of the map. */
export const CHUNKS = (RESOLUTION - 1) / CHUNK_CELLS;
/** Levels of detail a chunk is drawn at; each one halves the triangles along a side. */
export const CHUNK_LODS = 5;

/**
 * One chunk's grid (−0.5…0.5 on x and z) at a level of detail, in Shallot's `px py pz u  nx ny nz v` layout.
 * Its vertices land on heightmap samples once the chunk's entity places and scales it, and the terrain
 * material lifts them to their heights on the GPU, so changing the terrain never rebuilds a mesh.
 *
 * A skirt hangs from the border (y = −1, which the shader lowers), hiding the gaps where neighbors are drawn at
 * different levels. One unused vertex at y = 1 gives the culling bounds height; the entity's y scale fits them
 * to the chunk's terrain.
 */
export function chunkGrid(lod: number): { vertices: Float32Array; indices: Uint32Array } {
    const cells = CHUNK_CELLS >> lod;
    const n = cells + 1;
    const vertices: number[] = [];
    const indices: number[] = [];
    const vertex = (i: number, j: number, y: number) => {
        vertices.push(i / cells - 0.5, y, j / cells - 0.5, 0, 0, 1, 0, 0);
        return vertices.length / 8 - 1;
    };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) vertex(i, j, 0);
    for (let j = 0; j < cells; j++)
        for (let i = 0; i < cells; i++) {
            const a = j * n + i;
            const b = a + n;
            // Counter-clockwise seen from above (+y); heightAt splits cells along the same diagonal.
            indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
    // The border in one loop, counter-clockwise seen from above: down the left side, along the bottom, and back.
    const loop: [number, number][] = [];
    for (let k = 0; k < cells; k++) loop.push([0, k]);
    for (let k = 0; k < cells; k++) loop.push([k, cells]);
    for (let k = 0; k < cells; k++) loop.push([cells, cells - k]);
    for (let k = 0; k < cells; k++) loop.push([cells - k, 0]);
    const skirt = loop.map(([i, j]) => vertex(i, j, -1));
    for (let k = 0; k < loop.length; k++) {
        const next = (k + 1) % loop.length;
        const a = loop[k]![1] * n + loop[k]![0];
        const b = loop[next]![1] * n + loop[next]![0];
        indices.push(a, skirt[k]!, b, b, skirt[k]!, skirt[next]!);
    }
    vertices.push(0, 1, 0, 0, 0, 1, 0, 0);
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

/** Lowest and highest sample of each chunk, interleaved, row by row. */
export function chunkRanges(map: Heightmap): Float32Array<ArrayBuffer> {
    const out = new Float32Array(CHUNKS * CHUNKS * 2);
    for (let cj = 0; cj < CHUNKS; cj++)
        for (let ci = 0; ci < CHUNKS; ci++) {
            let min = Infinity;
            let max = -Infinity;
            for (let j = cj * CHUNK_CELLS; j <= (cj + 1) * CHUNK_CELLS; j++)
                for (let i = ci * CHUNK_CELLS; i <= (ci + 1) * CHUNK_CELLS; i++) {
                    const h = map.heights[j * RESOLUTION + i]!;
                    if (h < min) min = h;
                    if (h > max) max = h;
                }
            out.set([min, max], (cj * CHUNKS + ci) * 2);
        }
    return out;
}
