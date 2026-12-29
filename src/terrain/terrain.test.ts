import { expect, test } from "bun:test";
import {
    CHUNK_CELLS,
    CHUNK_LODS,
    CHUNKS,
    chunkGrid,
    chunkRanges,
    coverageThresholds,
    DEFAULT_SETTINGS,
    farmableFraction,
    generateHeightmap,
    type Heightmap,
    heightAt,
    PRESETS,
    RESOLUTION,
    sampleHeight,
    SEA_LEVEL,
    startPoint,
    type TerrainSettings,
    waterFraction,
} from "./generate";
import { Perlin } from "./noise";

const settings = (overrides: Partial<TerrainSettings> = {}): TerrainSettings => ({
    ...DEFAULT_SETTINGS,
    seed: 1234,
    ...overrides,
});
const made = new Map<string, Heightmap>();
/** A map to look at, made once for all the tests that look at the same one. */
function mapOf(s: TerrainSettings): Heightmap {
    const key = JSON.stringify(s);
    if (!made.has(key)) made.set(key, generateHeightmap(s));
    return made.get(key)!;
}
/** Every fourth sample each way finds a mountain as well as all of them do, sixteen times as fast. */
function highest(s: TerrainSettings): number {
    const noise = new Perlin(s.seed);
    const thresholds = coverageThresholds(noise, s);
    const at = (i: number) => (i / (RESOLUTION - 1) - 0.5) * s.size;
    let max = -Infinity;
    for (let j = 0; j < RESOLUTION; j += 4) for (let i = 0; i < RESOLUTION; i += 4) max = Math.max(max, sampleHeight(noise, s, at(i), at(j), thresholds));
    return max;
}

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

test("generation is finite everywhere", () => {
    const { heights } = mapOf(settings());
    expect(heights.length).toBe(RESOLUTION * RESOLUTION);
    expect(heights.every(Number.isFinite)).toBe(true);
});

test("generation is deterministic", () => {
    expect(generateHeightmap(settings()).heights).toEqual(mapOf(settings()).heights);
});

test("the mountain controls raise and remove peaks", () => {
    const none = highest(settings({ mountainCoverage: 0 }));
    const some = highest(settings({ mountainCoverage: 0.4, mountainHeight: 200 }));
    const tall = highest(settings({ mountainCoverage: 0.4, mountainHeight: 400 }));
    expect(none).toBeLessThan(40);
    expect(some).toBeGreaterThan(none + 80);
    expect(tall).toBeGreaterThan(some + 80);
});

test("lake coverage adds water inland", () => {
    const base = { coast: 0, riverWidth: 0, seed: 77 };
    const dry = waterFraction(mapOf(settings({ ...base, lakeCoverage: 0 })));
    const wet = waterFraction(mapOf(settings({ ...base, lakeCoverage: 0.5 })));
    expect(wet).toBeGreaterThan(dry + 0.1);
});

test("rivers cut channels below the water line", () => {
    const base = { coast: 0, lakeCoverage: 0, mountainCoverage: 0, seed: 5 };
    const dry = waterFraction(mapOf(settings({ ...base, riverWidth: 0 })));
    const wet = waterFraction(mapOf(settings({ ...base, riverWidth: 0.5 })));
    expect(wet).toBeGreaterThan(dry + 0.01);
});

test("coast sinks the map edge", () => {
    const inland = mapOf(settings({ coast: 0, lakeCoverage: 0, riverWidth: 0 }));
    const island = mapOf(settings({ coast: 1 }));
    expect(island.heights[0]!).toBeLessThan(SEA_LEVEL);
    expect(inland.heights[0]!).toBeGreaterThan(SEA_LEVEL);
});

test("map size scales the world without changing its shape per meter", () => {
    const small = mapOf(settings({ size: 1024, coast: 0 }));
    const big = mapOf(settings({ size: 4096, coast: 0 }));
    // The same world point has nearly the same height (only sampling density differs).
    expect(heightAt(big, 20, -30)).toBeCloseTo(heightAt(small, 20, -30), 0);
});

test("heightAt interpolates the samples and clamps outside the map", () => {
    const map = mapOf(settings());
    const n = RESOLUTION;
    const i = 100;
    const j = 150;
    const x = (i / (n - 1) - 0.5) * map.settings.size;
    const z = (j / (n - 1) - 0.5) * map.settings.size;
    expect(heightAt(map, x, z)).toBeCloseTo(map.heights[j * n + i]!, 4);
    expect(heightAt(map, -1e6, -1e6)).toBeCloseTo(map.heights[0]!, 3);
});

test("mountains dwarf the machines and barns, which are drawn at their real size", () => {
    // The combine is 4.5 m tall and the barn 8.5 m.
    for (const seed of [1, 7]) expect(highest(settings({ seed }))).toBeGreaterThan(20 * 8.5);
});

for (const [name, preset] of Object.entries(PRESETS))
    test(`a new ${name} game starts on dry, level ground`, () => {
        const map = mapOf(settings({ ...preset, seed: 7 }));
        expect(heightAt(map, ...startPoint(map))).toBeGreaterThan(SEA_LEVEL + map.settings.beachHeight);
    });

// After the presets above, whose maps it looks at.
test("flatness and the Farmland preset give mostly farmable land", () => {
    const rough = farmableFraction(mapOf(settings({ ...PRESETS.Highlands, seed: 7 })));
    const farm = farmableFraction(mapOf(settings({ ...PRESETS.Farmland, seed: 7 })));
    expect(farm).toBeGreaterThan(0.7);
    expect(farm).toBeGreaterThan(rough + 0.15);
});

test("ground chunks tile the map, face up, and put every vertex on a heightmap sample", () => {
    expect(CHUNKS * CHUNK_CELLS).toBe(RESOLUTION - 1);
    for (let lod = 0; lod < CHUNK_LODS; lod++) {
        const { vertices, indices } = chunkGrid(lod);
        const cells = CHUNK_CELLS >> lod;
        const at = (k: number) => [vertices[k * 8]!, vertices[k * 8 + 1]!, vertices[k * 8 + 2]!] as const;
        expect(indices.length).toBe(cells * cells * 6 + cells * 4 * 6);
        let area = 0;
        for (let t = 0; t < indices.length; t += 3) {
            const [a, b, c] = [at(indices[t]!), at(indices[t + 1]!), at(indices[t + 2]!)];
            const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
            expect(up).toBeGreaterThanOrEqual(-1e-9); // skirts are upright: zero
            area += up / 2;
        }
        expect(area).toBeCloseTo(1, 5);
        for (let k = 0; k < (cells + 1) ** 2; k++) {
            const sample = (at(k)[0] + 0.5) * CHUNK_CELLS;
            expect(sample).toBeCloseTo(Math.round(sample), 4);
        }
    }
});

test("chunk ranges bound the chunk's heights", () => {
    const map = mapOf(settings());
    const ranges = chunkRanges(map);
    expect(Math.min(...ranges)).toBe(map.min);
    expect(Math.max(...ranges)).toBe(map.max);
});
