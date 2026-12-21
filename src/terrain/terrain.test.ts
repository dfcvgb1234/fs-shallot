import { expect, test } from "bun:test";
import { BANDS, generateHeightmap, heightAt, MAX_HEIGHT, RESOLUTION, terrainGrid } from "./generate";
import { Perlin } from "./noise";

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
    // Lattice points are zero for gradient noise.
    expect(a.noise(3, 7)).toBe(0);
});

test("heightmaps span sea, sand, grass, stone and snow for many seeds", () => {
    for (const seed of [1, 7, 1234, 99999, 0xdeadbeef]) {
        const map = generateHeightmap(seed);
        expect(map.heights.length).toBe(RESOLUTION * RESOLUTION);
        const counts = [0, 0, 0, 0, 0];
        for (const h of map.heights) {
            expect(h).toBeGreaterThanOrEqual(0);
            expect(h).toBeLessThanOrEqual(MAX_HEIGHT + 1e-3);
            const t = h / MAX_HEIGHT;
            counts[t < BANDS.sea ? 0 : t < BANDS.sand ? 1 : t < BANDS.grass ? 2 : t < BANDS.stone ? 3 : 4]!++;
        }
        for (const count of counts) expect(count).toBeGreaterThan(0);
        // Edges are underwater (island falloff).
        expect(map.heights[0]! / MAX_HEIGHT).toBeLessThan(BANDS.sea);
    }
});

test("heightAt interpolates the samples and clamps outside the map", () => {
    const map = generateHeightmap(5);
    const n = RESOLUTION;
    // Texel (i, j) sits at world ((i / (n-1) - 0.5) * 256, ...).
    const i = 100;
    const j = 150;
    const x = (i / (n - 1) - 0.5) * 256;
    const z = (j / (n - 1) - 0.5) * 256;
    expect(heightAt(map, x, z)).toBeCloseTo(map.heights[j * n + i]!, 4);
    expect(heightAt(map, -1e6, -1e6)).toBeCloseTo(map.heights[0]!, 3);
});

test("the terrain grid matches the heightmap and faces up", () => {
    const { vertices, indices } = terrainGrid();
    expect(vertices.length).toBe(RESOLUTION * RESOLUTION * 8);
    expect(indices.length).toBe((RESOLUTION - 1) ** 2 * 6);
    // First triangle: counter-clockwise from above means cross(b - a, c - a).y > 0.
    const p = (k: number) => [vertices[k * 8]!, vertices[k * 8 + 1]!, vertices[k * 8 + 2]!];
    const [a, b, c] = [p(indices[0]!), p(indices[1]!), p(indices[2]!)];
    const e1 = [b[0]! - a[0]!, b[2]! - a[2]!];
    const e2 = [c[0]! - a[0]!, c[2]! - a[2]!];
    // y of cross product = e1.z * e2.x - e1.x * e2.z
    expect(e1[1]! * e2[0]! - e1[0]! * e2[1]!).toBeGreaterThan(0);
});
