import { expect, test } from "bun:test";
import { DEFAULT_SETTINGS, generateHeightmap, heightAt, PRESETS, RESOLUTION, SEA_LEVEL } from "../terrain/generate";
import { MAX_TUFTS, placeTufts, TUFT_SPACING, tuftMesh, tuftSpacing } from "./crops";
import { type Point2, pointInPolygon, polygonArea } from "./geometry";
import { fieldIdGrid } from ".";

const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
const square = (x: number, z: number, r: number): Point2[] => [
    [x - r, z - r],
    [x + r, z - r],
    [x + r, z + r],
    [x - r, z + r],
];

test("tufts are deterministic, inside the field and on dry land", () => {
    // The field the GPU test draws: it crosses a river, so some ground must be skipped.
    const points: Point2[] = [
        [-30, -20],
        [25, -25],
        [30, 20],
        [-25, 25],
    ];
    const area = polygonArea(points);
    const a = placeTufts({ id: 1, points }, map, area);
    const b = placeTufts({ id: 1, points }, map, area);
    expect(a).toEqual(b);
    const full = area / (TUFT_SPACING * TUFT_SPACING);
    expect(a.length).toBeGreaterThan(full * 0.8);
    expect(a.length).toBeLessThan(full * 1.02);
    const sandTop = SEA_LEVEL + map.settings.beachHeight;
    for (const tuft of a) {
        expect(pointInPolygon(tuft.x, tuft.z, points)).toBe(true);
        expect(tuft.y).toBeGreaterThanOrEqual(sandTop);
        expect(tuft.y).toBeCloseTo(heightAt(map, tuft.x, tuft.z), 5);
    }
});

test("a field over a lake grows nothing in the water", () => {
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
    const points = square(x, z, 4);
    expect(placeTufts({ id: 2, points }, map, polygonArea(points)).length).toBe(0);
});

test("big fields thin their tufts to stay under the cap", () => {
    const points = square(0, 0, 120);
    const area = polygonArea(points);
    expect(tuftSpacing(area)).toBeGreaterThan(TUFT_SPACING);
    expect(placeTufts({ id: 3, points }, map, area).length).toBeLessThanOrEqual(MAX_TUFTS * 1.02);
});

test("the tuft mesh has two cards per tuft, height in v and the seed in uv1", () => {
    const { vertices, indices, uv1 } = tuftMesh(
        [
            { x: 1, y: 2, z: 3, angle: 0, height: 1, seed: 7 },
            { x: -1, y: 0, z: 0, angle: 1, height: 0.9, seed: 200 },
        ],
        TUFT_SPACING,
    );
    expect(vertices.length).toBe(2 * 8 * 8);
    expect(indices.length).toBe(2 * 12);
    expect(Math.max(...indices)).toBe(15);
    // First card of the first tuft: bottom-left, then top-left (index 3).
    expect(vertices[7]).toBe(0);
    expect(vertices[3 * 8 + 1]).toBeCloseTo(3);
    expect(vertices[3 * 8 + 7]).toBe(1);
    expect(uv1.length).toBe(2 * 8 * 2);
    expect(uv1[0]).toBe(7);
    expect(uv1[8 * 2]).toBe(200);
    // Normals point up.
    for (let v = 0; v < vertices.length; v += 8) expect(vertices[v + 5]).toBe(1);
});

test("planted fields are negative in the id grid the terrain shader reads", () => {
    const grid = fieldIdGrid(
        [
            { id: 4, name: "", points: square(-40, 0, 10), color: 0, crop: null, sown: 0 },
            { id: 5, name: "", points: square(40, 0, 10), color: 0, crop: "wheat", sown: 1 },
        ],
        map,
    );
    const values = new Set(grid);
    expect(values.has(4)).toBe(true);
    expect(values.has(-5)).toBe(true);
    expect(values.has(5)).toBe(false);
});
