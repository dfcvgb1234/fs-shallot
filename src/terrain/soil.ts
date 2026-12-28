import { type Heightmap, PLAINS_LEVEL, RESOLUTION, SEA_LEVEL } from "./generate";
import { Perlin } from "./noise";

/**
 * Simulated soil at one heightmap sample. Nothing here is measured: it is a plausible soil
 * derived from the terrain (height, slope, distance to water) plus its own seeded noise.
 */
export interface Soil {
    /** particle-size fractions in percent; they sum to 100 */
    sand: number;
    silt: number;
    clay: number;
    ph: number;
    /** organic matter, percent of dry weight */
    organic: number;
    /** 0 = dry, 1 = waterlogged */
    moisture: number;
    /** 0 = poorly drained, 1 = free draining */
    drainage: number;
}

/** Soil layers sample their own noise, independent of the terrain layers but tied to the seed. */
export function soilNoise(seed: number): Perlin {
    return new Perlin((seed ^ 0x5011d) >>> 0);
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smoothstep = (a: number, b: number, x: number) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};
/** Noise in [0, 1], stretched like the terrain's fields. */
const unit = (noise: Perlin, x: number, z: number) =>
    clamp(noise.fbm(x, z, 3) * 1.3 + 0.5, 0, 1);

/** Slope at a sample as rise over run (tan of the angle), by central differences. */
export function slopeAt(map: Heightmap, k: number): number {
    const n = RESOLUTION;
    const cell = map.settings.size / (n - 1);
    const i = k % n;
    const j = (k - i) / n;
    const h = map.heights;
    const l = h[j * n + Math.max(0, i - 1)]!;
    const r = h[j * n + Math.min(n - 1, i + 1)]!;
    const d = h[Math.max(0, j - 1) * n + i]!;
    const u = h[Math.min(n - 1, j + 1) * n + i]!;
    const span = 2 * cell;
    return Math.hypot((r - l) / span, (u - d) / span);
}

/** The simulated soil at heightmap sample `k`. */
export function soilAt(map: Heightmap, noise: Perlin, k: number): Soil {
    const n = RESOLUTION;
    const { size, beachHeight, rockLine } = map.settings;
    const cell = size / (n - 1);
    const i = k % n;
    const j = (k - i) / n;
    const x = i * cell - size / 2;
    const z = j * cell - size / 2;
    const h = map.heights[k]!;
    const slope = slopeAt(map, k);
    const toWater = map.waterDistance[k]!;

    // Terrain drivers, each in [0, 1].
    const beach = 1 - smoothstep(SEA_LEVEL + beachHeight * 0.5, SEA_LEVEL + beachHeight + 1.5, h);
    const nearWater = Math.exp(-toWater / 50);
    const steep = smoothstep(0.08, 0.45, slope);
    const flat = 1 - smoothstep(0.02, 0.15, slope);
    const highland = smoothstep(rockLine * 0.5, rockLine * 1.1, h);
    const basin = flat * (1 - smoothstep(PLAINS_LEVEL - 1, PLAINS_LEVEL + 8, h)) * (1 - nearWater * 0.6);

    // Parent-material variation, so neighbouring fields differ even on the same terrain.
    const n1 = unit(noise, x / 640 + 13.7, z / 640 - 5.1);
    const n2 = unit(noise, x / 440 - 71.3, z / 440 + 27.9);
    const n3 = unit(noise, x / 520 + 45.2, z / 520 + 88.4);
    const n4 = unit(noise, x / 280 - 18.6, z / 280 - 63.2);
    const n5 = unit(noise, x / 800 + 91.1, z / 800 + 3.3);

    // Particle sizes: sandy beaches and slopes, silty floodplains, clay in still, low basins.
    const sandW = 22 + 55 * beach + 30 * (n1 - 0.3) + 20 * steep + 10 * highland;
    const siltW = 28 + 35 * nearWater * (1 - beach) + 25 * (n2 - 0.3);
    const clayW = 14 + 18 * basin + 22 * (n3 - 0.3) - 10 * beach;
    const sum = Math.max(1, sandW) + Math.max(1, siltW) + Math.max(1, clayW);
    let sand = (Math.max(1, sandW) / sum) * 100;
    let silt = (Math.max(1, siltW) / sum) * 100;
    let clay = (Math.max(1, clayW) / sum) * 100;
    // Keep each fraction in a plausible band and the total at exactly 100.
    sand = clamp(sand, 3, 95);
    clay = clamp(clay, 2, 70);
    silt = 100 - sand - clay;
    if (silt < 2) {
        const excess = 2 - silt;
        silt = 2;
        if (sand > clay) sand -= excess;
        else clay -= excess;
    }

    // Organic matter builds up on flat, moist, lower ground; thin on beaches, slopes and heights.
    const organic = clamp(
        1.2 + 3.5 * flat * (0.4 + 0.6 * nearWater) * (1 - highland) + 2 * (n4 - 0.5) - 1.5 * beach - 1.2 * steep,
        0.3,
        9,
    );

    // Water: clay holds it, sand and slopes shed it; next to water the ground stays damp.
    const underwater = h <= SEA_LEVEL;
    const moisture = underwater
        ? 1
        : clamp(0.22 + 0.45 * nearWater + 0.35 * (clay / 50) - 0.3 * (sand / 70) - 0.15 * steep + 0.05 * organic / 3, 0, 1);
    const drainage = clamp(
        0.5 + 0.5 * ((sand - 30) / 40) - 0.5 * ((clay - 20) / 30) + 0.3 * steep - 0.15 * basin,
        0,
        1,
    );

    // pH: organic-rich and upland soils run acidic; shell-sand beaches run alkaline.
    const ph = clamp(6.6 - 0.35 * (organic - 2.5) - 0.8 * highland + 0.6 * beach + 1.2 * (n5 - 0.5), 4.2, 8.6);

    return { sand, silt, clay, ph, organic, moisture, drainage };
}

/** Every soil type, from sandy over silty to heavy clay. */
export const SOIL_TYPES = [
    "Sand",
    "Loamy sand",
    "Sandy loam",
    "Sandy clay loam",
    "Sandy clay",
    "Loam",
    "Silt loam",
    "Silt",
    "Silty clay loam",
    "Clay loam",
    "Silty clay",
    "Clay",
] as const;
export type SoilType = (typeof SOIL_TYPES)[number];

/** A simplified USDA soil texture triangle. */
export function textureClass(soil: Pick<Soil, "sand" | "silt" | "clay">): SoilType {
    const { sand, silt, clay } = soil;
    if (clay >= 40) return silt >= 40 ? "Silty clay" : sand >= 45 ? "Sandy clay" : "Clay";
    if (clay >= 27) return sand >= 45 ? "Sandy clay loam" : silt >= 40 ? "Silty clay loam" : "Clay loam";
    if (sand >= 85) return "Sand";
    if (sand >= 70) return "Loamy sand";
    if (silt >= 80) return "Silt";
    if (silt >= 50) return "Silt loam";
    if (sand >= 52) return "Sandy loam";
    return "Loam";
}

/** 0–100: how well the soil grows crops, before considering slope or water. */
export function fertility(soil: Soil): number {
    const texture = textureClass(soil);
    let score = 55;
    score += (Math.min(soil.organic, 6) - 2.5) * 7;
    score -= Math.abs(soil.ph - 6.5) * 12;
    score -= Math.abs(soil.moisture - 0.5) * 40;
    if (soil.drainage < 0.25) score -= 10;
    if (texture.includes("loam") || texture === "Loam") score += 10;
    if (texture === "Sand" || texture === "Loamy sand") score -= 15;
    if (texture === "Clay" || texture === "Silty clay" || texture === "Sandy clay") score -= 8;
    return clamp(Math.round(score), 0, 100);
}

interface CropNeeds {
    name: string;
    ph: [number, number];
    moisture: [number, number];
    drainage: [number, number];
    /** acceptable sand percent */
    sand: [number, number];
    /** acceptable clay percent */
    clay: [number, number];
    /** steepest mean slope in degrees */
    maxSlope: number;
}

const CROPS: CropNeeds[] = [
    { name: "Wheat", ph: [6, 7.5], moisture: [0.35, 0.65], drainage: [0.35, 0.85], sand: [10, 55], clay: [12, 40], maxSlope: 8 },
    { name: "Barley", ph: [6.2, 8], moisture: [0.3, 0.6], drainage: [0.4, 1], sand: [15, 65], clay: [8, 35], maxSlope: 9 },
    { name: "Potatoes", ph: [5, 6.5], moisture: [0.4, 0.7], drainage: [0.5, 1], sand: [40, 80], clay: [3, 20], maxSlope: 6 },
    { name: "Maize", ph: [5.8, 7.2], moisture: [0.4, 0.7], drainage: [0.4, 0.9], sand: [20, 60], clay: [10, 32], maxSlope: 6 },
    { name: "Oats", ph: [5, 6.8], moisture: [0.45, 0.8], drainage: [0.2, 0.8], sand: [10, 60], clay: [10, 40], maxSlope: 10 },
    { name: "Rye", ph: [5, 7], moisture: [0.2, 0.55], drainage: [0.5, 1], sand: [45, 90], clay: [2, 18], maxSlope: 10 },
    { name: "Rapeseed", ph: [6, 7.5], moisture: [0.4, 0.7], drainage: [0.3, 0.8], sand: [10, 50], clay: [18, 45], maxSlope: 7 },
    { name: "Sugar beet", ph: [6.5, 7.8], moisture: [0.4, 0.65], drainage: [0.4, 0.9], sand: [15, 55], clay: [10, 30], maxSlope: 5 },
    { name: "Pasture", ph: [5, 8], moisture: [0.3, 0.95], drainage: [0, 1], sand: [0, 90], clay: [0, 70], maxSlope: 20 },
    { name: "Grass", ph: [5, 8], moisture: [0.35, 0.9], drainage: [0.1, 1], sand: [0, 80], clay: [0, 60], maxSlope: 16 },
];

/** 1 inside [lo, hi], falling linearly to 0 at `soft` beyond either end. */
function within(value: number, [lo, hi]: [number, number], soft: number): number {
    if (value >= lo && value <= hi) return 1;
    const gap = value < lo ? lo - value : value - hi;
    return Math.max(0, 1 - gap / soft);
}

function suits(crop: CropNeeds, soil: Soil, slopeDegrees: number): number {
    const score =
        within(soil.ph, crop.ph, 1) *
        within(soil.moisture, crop.moisture, 0.25) *
        within(soil.drainage, crop.drainage, 0.3) *
        within(soil.sand, crop.sand, 20) *
        within(soil.clay, crop.clay, 15) *
        within(slopeDegrees, [0, crop.maxSlope], crop.maxSlope * 0.6);
    // Pasture fits nearly anywhere, so it only shows when arable crops do poorly.
    return crop.name === "Pasture" ? score * 0.6 : score;
}

/** How well each crop suits this soil and mean slope, 0–1. */
export function suitability(soil: Soil, slopeDegrees: number): { name: string; suitability: number }[] {
    return CROPS.map((crop) => ({ name: crop.name, suitability: suits(crop, soil, slopeDegrees) }));
}

/** `suitability` of one crop, by name. */
export function suitabilityOf(name: string, soil: Soil, slopeDegrees: number): number {
    const crop = CROPS.find((c) => c.name === name);
    return crop ? suits(crop, soil, slopeDegrees) : 0;
}

/** Crops ranked by suitability for this soil and mean slope; the best few above 0.5. */
export function suggestCrops(soil: Soil, slopeDegrees: number): { name: string; suitability: number }[] {
    return suitability(soil, slopeDegrees)
        // Pasture stands for grass, which would be named everywhere.
        .filter((crop) => crop.suitability > 0.5 && crop.name !== "Grass")
        .sort((a, b) => b.suitability - a.suitability)
        .slice(0, 4);
}
