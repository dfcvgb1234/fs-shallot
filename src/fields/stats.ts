import { type Heightmap, RESOLUTION, SEA_LEVEL } from "../terrain/generate";
import type { Perlin } from "../terrain/noise";
import { fertility, type Soil, slopeAt, soilAt, suggestCrops, suitability, textureClass } from "../terrain/soil";
import { cellsInside, perimeter, type Point2, polygonArea } from "./geometry";

export interface FieldStats {
    /** plan area in m² (as on a map) */
    area: number;
    /** area following the ground's slope, in m² */
    surfaceArea: number;
    perimeter: number;
    /** heightmap samples inside the outline */
    samples: number;
    elevation: { min: number; mean: number; max: number };
    /** degrees */
    slope: { mean: number; max: number };
    /** share of the field, 0–1 */
    farmable: number;
    water: number;
    rock: number;
    /** soil averaged over the field's dry land; null when the field is all water */
    soil: (Soil & { texture: string; fertility: number }) | null;
    /** the crops that suit it best */
    crops: { name: string; suitability: number }[];
    /** how well every crop suits it, 0–1, by name */
    suitability: Record<string, number>;
    warnings: string[];
    /** the same about its soil, which a sample has to tell */
    soilWarnings: string[];
}

const DEG = 180 / Math.PI;
/** Steepest slope still worked by ordinary farm machinery, in degrees. */
export const FARMABLE_SLOPE = 8;

/** Statistics for the field outline `points` on `map`. */
export function fieldStats(points: readonly Point2[], map: Heightmap, noise: Perlin): FieldStats {
    const cells = cellsInside(points, map);
    const cell = map.settings.size / (RESOLUTION - 1);
    const area = polygonArea(points);
    const { beachHeight, rockLine } = map.settings;
    const limit = Math.tan(FARMABLE_SLOPE / DEG);

    let min = Infinity;
    let max = -Infinity;
    let heightSum = 0;
    let slopeSum = 0;
    let slopeMax = 0;
    let water = 0;
    let rock = 0;
    let farmable = 0;
    let surface = 0;
    const totals: Soil = { sand: 0, silt: 0, clay: 0, ph: 0, organic: 0, moisture: 0, drainage: 0 };
    let land = 0;

    for (const k of cells) {
        const h = map.heights[k]!;
        const slope = slopeAt(map, k);
        min = Math.min(min, h);
        max = Math.max(max, h);
        heightSum += h;
        surface += cell * cell * Math.sqrt(1 + slope * slope);
        if (h <= SEA_LEVEL) {
            water++;
            continue;
        }
        const degrees = Math.atan(slope) * DEG;
        slopeSum += degrees;
        slopeMax = Math.max(slopeMax, degrees);
        if (h >= rockLine) rock++;
        if (slope < limit && h > SEA_LEVEL + beachHeight && h < rockLine) farmable++;
        const soil = soilAt(map, noise, k);
        for (const key of Object.keys(totals) as (keyof Soil)[]) totals[key] += soil[key];
        land++;
    }

    const count = cells.length;
    const share = (v: number) => (count === 0 ? 0 : v / count);
    let soil: FieldStats["soil"] = null;
    let crops: FieldStats["crops"] = [];
    let suits: FieldStats["suitability"] = {};
    const meanSlope = land === 0 ? 0 : slopeSum / land;
    if (land > 0) {
        const mean = Object.fromEntries(
            Object.entries(totals).map(([key, value]) => [key, value / land]),
        ) as unknown as Soil;
        soil = { ...mean, texture: textureClass(mean), fertility: fertility(mean) };
        crops = suggestCrops(mean, meanSlope);
        suits = Object.fromEntries(suitability(mean, meanSlope).map((crop) => [crop.name, crop.suitability]));
    }

    const stats: FieldStats = {
        area,
        // Under-sampled fields (a few cells) would understate the slope correction; scale it to the plan area.
        surfaceArea: count === 0 ? area : area * (surface / (count * cell * cell)),
        perimeter: perimeter(points),
        samples: count,
        elevation: count === 0 ? { min: 0, mean: 0, max: 0 } : { min, mean: heightSum / count, max },
        slope: { mean: meanSlope, max: slopeMax },
        farmable: share(farmable),
        water: share(water),
        rock: share(rock),
        soil,
        crops,
        suitability: suits,
        warnings: [],
        soilWarnings: [],
    };
    stats.warnings = warningsFor(stats);
    stats.soilWarnings = soilWarningsFor(stats);
    return stats;
}

function warningsFor(stats: FieldStats): string[] {
    const out: string[] = [];
    const pct = (v: number) => `${Math.round(v * 100)}%`;
    if (stats.samples === 0) return ["Too small to measure on this map"];
    if (stats.water >= 0.02) out.push(`${pct(stats.water)} of this field is under water`);
    if (stats.rock >= 0.05) out.push(`${pct(stats.rock)} is above the rock line`);
    if (stats.slope.max >= 12) out.push(`Steep in places: up to ${stats.slope.max.toFixed(0)}°`);
    return out;
}

function soilWarningsFor(stats: FieldStats): string[] {
    const out: string[] = [];
    if (stats.soil && stats.soil.drainage < 0.25) out.push("Poorly drained: may waterlog");
    if (stats.soil && stats.soil.ph < 5.5) out.push("Acidic soil: needs liming for most crops");
    if (stats.soil && stats.soil.ph > 7.8) out.push("Alkaline soil");
    return out;
}
