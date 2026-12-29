import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { DEFAULT_SETTINGS, generateHeightmap, heightAt, PRESETS, RESOLUTION, SEA_LEVEL } from "../terrain/generate";
import { Picture } from "../picture";
import { Terrain } from "../terrain";
import { CROP, CUT, FIELD_ID, Ground } from "../terrain/ground";
import type { Field } from ".";
import { countCells, coverField, cropGrows, regrowField, uncoverField } from "./cover";
import { cardWidth, cropTiles, nearFirst, SIDES, standing, TILE_SIZES, TILE_TUFTS, tileRank, tileSide, tuftTile } from "./crops";
import { type Point2, pointInPolygon, polygonArea } from "./geometry";

const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
const square = (x: number, z: number, r: number): Point2[] => [
    [x - r, z - r],
    [x + r, z - r],
    [x + r, z + r],
    [x - r, z + r],
];
const field = (id: number, points: Point2[], crop: Field["crop"] = "wheat"): Field => ({
    id,
    name: "",
    owner: 0,
    points,
    color: 0,
    crop,
    growth: null,
    sown: 1,
    note: "",
    previous: null,
    bareSince: null,
    soil: "worked",
    workedBy: null,
    fertilized: null,
    straw: null,
    rotation: 0,
    step: 0,
    sowBy: null,
    notBefore: null,
});
function grid() {
    const { cover } = Ground.create();
    cover.reset(map.settings.size);
    return cover;
}

test("a field covers exactly the cells inside its outline, at a meter each", () => {
    const cover = grid();
    const points: Point2[] = [
        [-130, -120],
        [125, -145],
        [30, 20],
        [160, 120],
        [-125, 125],
    ];
    coverField(cover, field(7, points), map);
    const { total } = countCells(cover, { id: 7, points }, CROP);
    expect(total / polygonArea(points)).toBeCloseTo(1, 2);
    for (let z = -150; z < 150; z += 7)
        for (let x = -150; x < 170; x += 7) {
            const [i, j] = [cover.cell(x), cover.cell(z)];
            const inside = pointInPolygon(cover.center(i), cover.center(j), points);
            expect((cover.get(i, j) & FIELD_ID) === 7).toBe(inside);
        }
});

test("crops grow on dry, gentle ground only", () => {
    const n = RESOLUTION;
    const cell = map.settings.size / (n - 1);
    let grown = 0;
    let bare = 0;
    for (let k = 0; k < map.heights.length; k += 1009) {
        const x = (k % n) * cell - map.settings.size / 2;
        const z = Math.floor(k / n) * cell - map.settings.size / 2;
        const y = heightAt(map, x, z);
        if (cropGrows(map, x, z)) {
            grown++;
            expect(y).toBeGreaterThanOrEqual(SEA_LEVEL + map.settings.beachHeight - 1e-3);
            expect(y).toBeLessThanOrEqual(SEA_LEVEL + map.settings.rockLine + 1e-3);
        } else bare++;
    }
    expect(grown).toBeGreaterThan(bare);
    expect(bare).toBeGreaterThan(20);
});

test("later fields cover earlier ones; sowing and removing touch only a field's own cells", () => {
    const cover = grid();
    const big = field(1, square(0, 0, 100));
    const small = field(2, square(20, 0, 20), null);
    coverField(cover, big, map);
    coverField(cover, small, map);
    const at = (x: number, z: number) => cover.get(cover.cell(x), cover.cell(z));
    expect(at(20, 0)).toBe(2);
    expect(at(-60, 0)).toBe(1 | CROP);

    // Cut, then sown again: standing, and the small field is left alone.
    const page = cover.pageAt(cover.cell(-60) >> 6, cover.cell(0) >> 6)!;
    for (let k = 0; k < page.data.length; k++) if (page.data[k]) page.data[k]! |= CUT;
    expect(at(-60, 0) & CUT).toBe(CUT);
    coverField(cover, big, map, "own");
    expect(at(-60, 0)).toBe(1 | CROP);
    expect(at(20, 0)).toBe(2);

    // Removing the small field frees its ground for the one under it; removing both leaves no pages.
    uncoverField(cover, 2, small.points);
    expect(at(20, 0)).toBe(0);
    coverField(cover, big, map, "free");
    expect(at(20, 0)).toBe(1 | CROP);
    uncoverField(cover, 1, big.points);
    expect(cover.pages.size).toBe(0);
});

test("hundreds of large fields fit in the pages they use", () => {
    const cover = grid();
    const start = performance.now();
    let id = 0;
    let area = 0;
    for (let row = 0; row < 15; row++)
        for (let column = 0; column < 20; column++) {
            const points = square(-1800 + column * 190, -1700 + row * 240, 90);
            area += polygonArea(points);
            coverField(cover, field(++id, points), map);
        }
    const ms = performance.now() - start;
    console.info(`${id} fields, ${(area / 1e4).toFixed(0)} ha, ${cover.pages.size} pages, ${ms.toFixed(0)} ms`);
    expect(id).toBe(300);
    expect(cover.pages.size).toBeLessThanOrEqual((map.settings.size / 64) ** 2);
    expect(ms).toBeLessThan(5000);
});

test("wheat tiles hold two cards per tuft, inside the tile, each leading back to its root", () => {
    for (const [level, size] of TILE_SIZES.entries()) {
        const { vertices, indices, uv1, root } = tuftTile(level);
        const count = TILE_TUFTS * TILE_TUFTS;
        expect(vertices.length).toBe((count * 8 + 2) * 8);
        expect(indices.length).toBe(count * 12);
        expect(Math.max(...indices)).toBe(count * 8 - 1);
        const width = cardWidth(size / TILE_TUFTS);
        for (let tuft = 0; tuft < count; tuft += 37) {
            const first = tuft * 8;
            const rx = vertices[first * 8]! + root[first * 2]!;
            const rz = vertices[first * 8 + 2]! + root[first * 2 + 1]!;
            expect(Math.max(Math.abs(rx), Math.abs(rz))).toBeLessThanOrEqual(size / 2);
            for (let v = first; v < first + 8; v++) {
                expect(vertices[v * 8]! + root[v * 2]!).toBeCloseTo(rx, 4);
                expect(vertices[v * 8 + 2]! + root[v * 2 + 1]!).toBeCloseTo(rz, 4);
                expect(Math.hypot(root[v * 2]!, root[v * 2 + 1]!)).toBeCloseTo(width / 2, 4);
                expect(uv1[v * 2]).toBe(uv1[first * 2]!);
            }
        }
    }
});

test("the tufts of a tile come from near to far, whatever side the camera is on", () => {
    const tile = tuftTile(1);
    const triangles = (indices: Uint32Array) => Array.from({ length: indices.length / 3 }, (_, i) => indices.slice(i * 3, i * 3 + 3).join()).sort();
    const all = triangles(tile.indices);
    for (let i = 0; i < 24; i++) {
        const angle = (i / 24) * 2 * Math.PI;
        // From a camera 200 m off to the tile.
        const [dx, dz] = [Math.cos(angle) * 200, Math.sin(angle) * 200];
        const side = tileSide(dx, dz);
        expect(side).toBeWithin(0, SIDES);
        const indices = nearFirst(tile, side);
        expect(triangles(indices)).toEqual(all);
        // How far the tufts are, over the first and the last eighth of the order.
        const far = (from: number, to: number) => {
            let sum = 0;
            for (let at = from; at < to; at++) sum += Math.hypot(tile.vertices[indices[at]! * 8]! + dx, tile.vertices[indices[at]! * 8 + 2]! + dz);
            return sum / (to - from);
        };
        const eighth = indices.length / 8;
        expect(far(indices.length - eighth, indices.length) - far(0, eighth)).toBeGreaterThan(TILE_SIZES[1] * 0.7);
    }
    // Nearer tiles come first, and finer ones before coarser.
    const ranks = [tileRank(0, 5), tileRank(0, 20), tileRank(0, 40), tileRank(0, 90), tileRank(1, 60), tileRank(2, 150)];
    expect(ranks).toEqual([0, 1, 2, 3, 4, 5]);
});

test("editing the ground moves the crop with it, inside the edit only, and leaves cut wheat cut", () => {
    const flat = { ...map, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(12) };
    const cover = grid();
    const planted = field(3, square(0, 0, 60));
    coverField(cover, planted, flat);
    const cell = (x: number, z: number) => cover.get(cover.cell(x), cover.cell(z));
    const page = cover.pageAt(cover.cell(20.5) >> 6, cover.cell(20.5) >> 6)!;
    page.data[(cover.cell(20.5) & 63) * 64 + (cover.cell(20.5) & 63)]! |= CUT;
    // The whole field floods, but only part of it was reported edited.
    flat.heights.fill(-2);
    regrowField(cover, planted, flat, [0, 0, 40, 40]);
    expect(cell(10.5, 10.5)).toBe(3);
    expect(cell(-10.5, -10.5)).toBe(3 | CROP);
    expect(cell(20.5, 20.5)).toBe(3 | CROP | CUT);
    // Raised again, it grows back.
    flat.heights.fill(12);
    regrowField(cover, planted, flat, [0, 0, 40, 40]);
    expect(cell(10.5, 10.5)).toBe(3 | CROP);
});

test("where crop stands on a page is known by square, and again after every change", () => {
    const cover = grid();
    const points = square(0, 0, 90);
    coverField(cover, field(3, points), map);
    const scan = (page: Parameters<typeof standing>[0]) => {
        let bits = 0;
        for (let k = 0; k < 64 * 64; k++) if ((page.data[k]! & (CROP | CUT)) === CROP) bits |= 1 << ((k >> 10) * 4 + ((k & 63) >> 4));
        return bits;
    };
    const check = () => [...cover.pages.values()].map((page) => {
        expect(standing(page)).toBe(scan(page));
        return standing(page);
    });
    const before = check();
    expect(before.some((bits) => bits !== 0 && bits !== 0xffff)).toBe(true);
    // Cut a page but for one stalk.
    const page = [...cover.pages.values()].find((p) => standing(p) === 0xffff)!;
    for (let k = 1; k < page.data.length; k++) page.data[k]! |= CUT;
    cover.touch(page);
    expect(standing(page)).toBe(1);
    check();
});

test("crops are drawn as far off as the player wants them", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        world.resource(Terrain).map = map;
        const { cover } = world.resource(Ground);
        cover.reset(map.settings.size);
        coverField(cover, field(1, square(0, 0, 900)), map);
        const furthest = (reach?: number) => Math.max(...cropTiles(world, [0, heightAt(map, 0, 0) + 5, 0], reach).map(({ x, z }) => Math.hypot(x, z)));
        const usual = furthest();
        expect(usual).toBeGreaterThan(250);
        expect(furthest(320)).toBe(usual);
        world.resource(Picture).cropDistance = 160;
        expect(furthest()).toBeLessThan(230);
        world.resource(Picture).cropDistance = 480;
        expect(furthest()).toBeGreaterThan(400);
    } finally {
        app.dispose();
    }
});
