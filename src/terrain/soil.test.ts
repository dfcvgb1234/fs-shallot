import { expect, test } from "bun:test";
import { fieldStats } from "../fields/stats";
import type { Point2 } from "../fields/geometry";
import { DEFAULT_SETTINGS, generateHeightmap, PRESETS, RESOLUTION, SEA_LEVEL } from "./generate";
import { soilAt, soilNoise, suggestCrops, textureClass } from "./soil";

const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
const noise = soilNoise(map.settings.seed);

test("soil is deterministic and its fractions sum to 100", () => {
    for (let k = 0; k < map.heights.length; k += 997) {
        const a = soilAt(map, noise, k);
        const b = soilAt(map, soilNoise(map.settings.seed), k);
        expect(a).toEqual(b);
        expect(a.sand + a.silt + a.clay).toBeCloseTo(100, 6);
        for (const v of [a.sand, a.silt, a.clay]) expect(v).toBeGreaterThan(0);
        expect(a.ph).toBeGreaterThanOrEqual(4.2);
        expect(a.ph).toBeLessThanOrEqual(8.6);
    }
});

test("beaches are sandier than inland fields", () => {
    let beach = 0, beachN = 0, inland = 0, inlandN = 0;
    for (let k = 0; k < map.heights.length; k += 13) {
        const h = map.heights[k]!;
        const sand = soilAt(map, noise, k).sand;
        if (h > SEA_LEVEL && h < 1.2) { beach += sand; beachN++; }
        else if (h > 12 && h < 24 && map.waterDistance[k]! > 160) { inland += sand; inlandN++; }
    }
    expect(beachN).toBeGreaterThan(50);
    expect(inlandN).toBeGreaterThan(50);
    expect(beach / beachN).toBeGreaterThan(inland / inlandN + 15);
});

test("texture classes follow the triangle", () => {
    expect(textureClass({ sand: 40, silt: 40, clay: 20 })).toBe("Loam");
    expect(textureClass({ sand: 90, silt: 6, clay: 4 })).toBe("Sand");
    expect(textureClass({ sand: 20, silt: 25, clay: 55 })).toBe("Clay");
    expect(textureClass({ sand: 20, silt: 65, clay: 15 })).toBe("Silt loam");
});

test("crop suggestions follow the soil", () => {
    const loam = { sand: 40, silt: 40, clay: 20, ph: 6.6, organic: 3, moisture: 0.5, drainage: 0.6 };
    expect(suggestCrops(loam, 2).map((c) => c.name)).toContain("Wheat");
    const sandy = { sand: 75, silt: 18, clay: 7, ph: 5.8, organic: 1.5, moisture: 0.35, drainage: 0.9 };
    expect(suggestCrops(sandy, 2).map((c) => c.name)).toContain("Rye");
    expect(suggestCrops(loam, 25).map((c) => c.name)).not.toContain("Wheat");
});

/** A square field centred on the flattest dry stretch near the map centre. */
function flatField(): Point2[] {
    const n = RESOLUTION;
    const cell = map.settings.size / (n - 1);
    let best = -1, bestScore = Infinity;
    for (let j = n / 4; j < (3 * n) / 4; j += 8)
        for (let i = n / 4; i < (3 * n) / 4; i += 8) {
            const k = Math.floor(j) * n + Math.floor(i);
            let spread = 0;
            for (let d = -12; d <= 12; d += 4)
                for (let e = -12; e <= 12; e += 4) {
                    const h = map.heights[k + d * n + e]!;
                    if (h <= 3) spread += 100;
                    spread += Math.abs(h - map.heights[k]!);
                }
            if (spread < bestScore) { bestScore = spread; best = k; }
        }
    const x = (best % n) * cell - map.settings.size / 2;
    const z = Math.floor(best / n) * cell - map.settings.size / 2;
    const r = 12 * cell;
    return [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];
}

test("a flat Farmland field is farmable and fertile", () => {
    const stats = fieldStats(flatField(), map, noise);
    expect(stats.samples).toBeGreaterThan(400);
    expect(stats.farmable).toBeGreaterThan(0.9);
    expect(stats.water).toBe(0);
    expect(stats.soil).not.toBeNull();
    expect(stats.soil!.fertility).toBeGreaterThan(40);
    expect(stats.crops.length).toBeGreaterThan(0);
    expect(stats.surfaceArea).toBeGreaterThanOrEqual(stats.area * 0.98);
});

test("a field over a lake reports its water", () => {
    // Find a lake sample away from the map edge and put a field around it.
    const n = RESOLUTION;
    const cell = map.settings.size / (n - 1);
    let lake = -1;
    for (let k = n * (n >> 2); k < n * ((3 * n) >> 2) && lake < 0; k++) {
        const i = k % n;
        if (i > n / 4 && i < (3 * n) / 4 && map.heights[k]! < -2) lake = k;
    }
    expect(lake).toBeGreaterThan(-1);
    const x = (lake % n) * cell - map.settings.size / 2;
    const z = Math.floor(lake / n) * cell - map.settings.size / 2;
    const stats = fieldStats([[x - 20, z - 20], [x + 20, z - 20], [x + 20, z + 20], [x - 20, z + 20]], map, noise);
    expect(stats.water).toBeGreaterThan(0.2);
    expect(stats.warnings.some((w) => w.includes("under water"))).toBe(true);
});
