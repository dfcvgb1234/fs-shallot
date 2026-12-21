import { expect, test } from "bun:test";
import {
    DEFAULT_SETTINGS,
    farmableFraction,
    generateHeightmap,
    heightAt,
    PRESETS,
    RESOLUTION,
    SEA_LEVEL,
    type TerrainSettings,
    terrainGrid,
    waterFraction,
} from "./generate";
import { Perlin } from "./noise";

const settings = (overrides: Partial<TerrainSettings> = {}): TerrainSettings => ({
    ...DEFAULT_SETTINGS,
    seed: 1234,
    ...overrides,
});
const highest = (s: TerrainSettings) => generateHeightmap(s).max;

test("perlin noise is deterministic per seed and bounded", () => {
    const a = new Perlin(42);
    const b = new Perlin(42);
    const c = new Perlin(43);
    let differs = false;
    for (let i = 0; i < 500; i++) {
        const x = i * 0.137;
        const y = i * 0.291;
        expect(a.fbm(x, y)).toBe(b.fbm(x, y));
        if (a.fbm(x, y) !== c.fbm(x, y)) differs = true;
        expect(Math.abs(a.noise(x, y))).toBeLessThanOrEqual(1);
    }
    expect(differs).toBe(true);
    expect(a.noise(3, 7)).toBe(0);
});

test("generation is deterministic and finite", () => {
    const a = generateHeightmap(settings());
    const b = generateHeightmap(settings());
    expect(a.heights).toEqual(b.heights);
    expect(a.heights.length).toBe(RESOLUTION * RESOLUTION);
    for (const h of a.heights) expect(Number.isFinite(h)).toBe(true);
});

test("the mountain controls raise and remove peaks", () => {
    const none = highest(settings({ mountainCoverage: 0 }));
    const some = highest(settings({ mountainCoverage: 0.4, mountainHeight: 40 }));
    const tall = highest(settings({ mountainCoverage: 0.4, mountainHeight: 80 }));
    expect(none).toBeLessThan(15);
    expect(some).toBeGreaterThan(none + 15);
    expect(tall).toBeGreaterThan(some + 15);
});

test("lake coverage adds water inland", () => {
    const base = { coast: 0, riverWidth: 0, seed: 77 };
    const dry = waterFraction(generateHeightmap(settings({ ...base, lakeCoverage: 0 })));
    const wet = waterFraction(generateHeightmap(settings({ ...base, lakeCoverage: 0.5 })));
    expect(wet).toBeGreaterThan(dry + 0.1);
});

test("rivers cut channels below the water line", () => {
    const base = { coast: 0, lakeCoverage: 0, mountainCoverage: 0, seed: 5 };
    const dry = waterFraction(generateHeightmap(settings({ ...base, riverWidth: 0 })));
    const wet = waterFraction(generateHeightmap(settings({ ...base, riverWidth: 0.5 })));
    expect(wet).toBeGreaterThan(dry + 0.01);
});

test("coast sinks the map edge", () => {
    const inland = generateHeightmap(settings({ coast: 0, lakeCoverage: 0, riverWidth: 0 }));
    const island = generateHeightmap(settings({ coast: 1 }));
    expect(island.heights[0]!).toBeLessThan(SEA_LEVEL);
    expect(inland.heights[0]!).toBeGreaterThan(SEA_LEVEL);
});

test("flatness and the Farmland preset give mostly farmable land", () => {
    const rough = farmableFraction(generateHeightmap(settings({ ...PRESETS.Highlands })));
    const farm = farmableFraction(generateHeightmap(settings({ ...PRESETS.Farmland })));
    expect(farm).toBeGreaterThan(0.7);
    expect(farm).toBeGreaterThan(rough + 0.15);
});

test("map size scales the world without changing its shape per meter", () => {
    const small = generateHeightmap(settings({ size: 128, coast: 0 }));
    const big = generateHeightmap(settings({ size: 512, coast: 0 }));
    // The same world point has nearly the same height (only sampling density differs).
    expect(heightAt(big, 20, -30)).toBeCloseTo(heightAt(small, 20, -30), 0);
});

test("heightAt interpolates the samples and clamps outside the map", () => {
    const map = generateHeightmap(settings());
    const n = RESOLUTION;
    const i = 100;
    const j = 150;
    const x = (i / (n - 1) - 0.5) * map.settings.size;
    const z = (j / (n - 1) - 0.5) * map.settings.size;
    expect(heightAt(map, x, z)).toBeCloseTo(map.heights[j * n + i]!, 4);
    expect(heightAt(map, -1e6, -1e6)).toBeCloseTo(map.heights[0]!, 3);
});

test("the terrain grid is a unit square that faces up", () => {
    const { vertices, indices } = terrainGrid();
    expect(vertices.length).toBe(RESOLUTION * RESOLUTION * 8);
    expect(indices.length).toBe((RESOLUTION - 1) ** 2 * 6);
    expect(vertices[0]).toBe(-0.5);
    expect(vertices[(RESOLUTION * RESOLUTION - 1) * 8]).toBe(0.5);
    const p = (k: number) => [vertices[k * 8]!, vertices[k * 8 + 2]!];
    const [a, b, c] = [p(indices[0]!), p(indices[1]!), p(indices[2]!)];
    const e1 = [b[0]! - a[0]!, b[1]! - a[1]!];
    const e2 = [c[0]! - a[0]!, c[1]! - a[1]!];
    expect(e1[1]! * e2[0]! - e1[0]! * e2[1]!).toBeGreaterThan(0);
});
