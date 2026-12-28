import { expect, test } from "bun:test";
import { RoadGraph } from "../roads/graph";
import { VehicleBarn } from "../structures/barn";
import { DEFAULT_SETTINGS, generateHeightmap, heightAt, PRESETS, SEA_LEVEL } from "../terrain/generate";
import { coverField } from "../fields/cover";
import type { Field } from "../fields";
import { encodeRoad, FIELD_ID, Ground, decodeRoad } from "../terrain/ground";
import { shadowReach } from "../picture";
import { mayGrow } from "./view";
import { grassShare } from "./materials";
import { BLADES_PER_TUFT, grassPatch, PATCH_SIZE, plantMesh, TUFTS_PER_PATCH } from "./meshes";
import { Obstacles } from "./obstacles";
import { cellsAcross, DEFAULT_VEGETATION, forestMask, placePlants as place, riseAt, spotsWithin, type VegetationSettings } from "./placement";

const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS.Farmland, size: 1024, seed: 1234 });
const placePlants = (m: typeof map, settings: VegetationSettings) =>
    place(m, settings, forestMask(m.settings.seed, m.settings.size, settings.trees));
const plants = placePlants(map, DEFAULT_VEGETATION);
const trees = plants.filter((p) => p.kind === "tree");

test("trees and bushes grow on gentle ground between the beach and the rock line", () => {
    expect(trees.length).toBeGreaterThan(100);
    expect(plants.length - trees.length).toBeGreaterThan(50);
    for (const p of plants) {
        expect(p.y).toBe(heightAt(map, p.x, p.z));
        expect(p.y).toBeGreaterThan(SEA_LEVEL + map.settings.beachHeight);
        expect(p.y).toBeLessThan(SEA_LEVEL + map.settings.rockLine);
        expect(riseAt(map, p.x, p.z)).toBeLessThanOrEqual(p.kind === "tree" ? 0.6 : 0.75);
    }
    expect(new Set(plants.map((p) => p.key)).size).toBe(plants.length);
});

test("the same seed grows the same plants, another seed others", () => {
    expect(placePlants(map, DEFAULT_VEGETATION)).toEqual(plants);
    const other = generateHeightmap({ ...map.settings, seed: 99 });
    expect(placePlants(other, DEFAULT_VEGETATION).map((p) => p.x)).not.toEqual(plants.map((p) => p.x));
});

test("the tree and bush settings go from none to more", () => {
    const count = (settings: Partial<typeof DEFAULT_VEGETATION>, kind: string) =>
        placePlants(map, { ...DEFAULT_VEGETATION, ...settings }).filter((p) => p.kind === kind).length;
    expect(count({ trees: 0 }, "tree")).toBe(0);
    expect(count({ trees: 0.6 }, "tree")).toBeGreaterThan(trees.length * 1.5);
    expect(count({ bushes: 0 }, "bush")).toBe(0);
    expect(count({ bushes: 1 }, "bush")).toBeGreaterThan(plants.length - trees.length);
});

test("forests are as dense on the largest map, and a share of the plants is a subset of them", () => {
    const big = generateHeightmap({ ...map.settings, size: 8192 });
    const mask = forestMask(1234, 8192, 1);
    const range = { i0: 500, j0: 500, i1: 560, j1: 560 };
    const all = place(big, { trees: 1, bushes: 1, grass: 1 }, mask, range);
    expect(all.filter((p) => p.kind === "tree").length).toBeGreaterThan(60 * 60 * 0.5);
    const some = place(big, { trees: 1, bushes: 1, grass: 1 }, mask, range, { tree: 0.2, bush: 0 });
    const byKey = new Map(all.map((p) => [p.key, p]));
    expect(some.length).toBeGreaterThan(300);
    for (const p of some) expect(byKey.get(p.key)!).toEqual(p);
    // Placing tile by tile gives the same plants as all at once.
    const cells = cellsAcross(1024);
    const half = Math.floor(cells / 2);
    const own = forestMask(1234, 1024, DEFAULT_VEGETATION.trees);
    const parts = [[0, 0], [half, 0], [0, half], [half, half]].flatMap(([i0, j0]) =>
        place(map, DEFAULT_VEGETATION, own, { i0: i0!, j0: j0!, i1: i0! ? cells : half, j1: j0! ? cells : half }),
    );
    expect(parts.map((p) => p.key).sort()).toEqual(plants.map((p) => p.key).sort());
});

test("editing the ground only changes the plants there", () => {
    const [hx, hz] = [trees[0]!.x, trees[0]!.z];
    const n = Math.sqrt(map.heights.length);
    const heights = map.heights.map((h, k) => {
        const x = ((k % n) / (n - 1) - 0.5) * map.settings.size;
        const z = (Math.floor(k / n) / (n - 1) - 0.5) * map.settings.size;
        return Math.hypot(x - hx, z - hz) < 15 ? SEA_LEVEL - 2 : h;
    });
    const after = new Set(placePlants({ ...map, heights }, DEFAULT_VEGETATION).map((p) => p.key));
    expect(after.has(trees[0]!.key)).toBe(false);
    // Water distance is unchanged here, so everything out of reach of the pit stays.
    for (const p of plants) if (Math.hypot(p.x - hx, p.z - hz) > 20) expect(after.has(p.key)).toBe(true);
});

test("fields, roads, buildings and barn yards stay clear", () => {
    const field = { points: [[-60, -60], [-20, -60], [-20, -20], [-60, -20]] as [number, number][] };
    const roads = new RoadGraph();
    roads.addRoad([[0, -100], [0, 100]], "asphalt-road");
    const barn = new VehicleBarn();
    barn.position = [50, 40];
    barn.heading = Math.PI / 2;
    const obstacles = new Obstacles([field], roads, [barn]);
    const blocked = obstacles.within([-100, -100, 100, 100])!;
    expect(blocked(-40, -40, "tree")).toBe(true);
    expect(blocked(-18, -40, "tree")).toBe(true); // crown would overhang the field
    expect(blocked(-18, -40, "bush")).toBe(false);
    expect(blocked(6, 0, "tree")).toBe(true);
    expect(blocked(50, 40, "bush")).toBe(true);
    expect(blocked(70, 40, "tree")).toBe(true); // the yard, in front (+x)
    expect(blocked(35, 40, "tree")).toBe(false); // behind it
    expect(obstacles.within([200, 200, 300, 300])).toBeNull();
    // A tile that only just reaches an obstacle still sees it.
    expect(obstacles.within([-19, -45, 0, -35])!(-18, -40, "tree")).toBe(true);
});

test("plant meshes stand on the ground, with outward faces and no broken values", () => {
    for (const species of ["oak", "birch", "spruce", "bush", "flowering-bush"] as const) {
        const { vertices, indices, color } = plantMesh(species);
        expect(vertices.every(Number.isFinite)).toBe(true);
        expect(color.length).toBe((vertices.length / 8) * 4);
        expect(color.every((c) => c >= 0 && c <= 1)).toBe(true);
        expect(indices.length / 3).toBeLessThan(500);
        // Closed shapes wound outward enclose a positive volume.
        let volume = 0;
        let top = 0;
        for (let i = 0; i < indices.length; i += 3) {
            const [a, b, c] = [0, 1, 2].map((k) => Array.from(vertices.subarray(indices[i + k]! * 8, indices[i + k]! * 8 + 3)));
            volume +=
                (a![0]! * (b![1]! * c![2]! - b![2]! * c![1]!) +
                    a![1]! * (b![2]! * c![0]! - b![0]! * c![2]!) +
                    a![2]! * (b![0]! * c![1]! - b![1]! * c![0]!)) / 6;
            top = Math.max(top, a![1]!, b![1]!, c![1]!);
        }
        expect(volume).toBeGreaterThan(0.5);
        expect(top).toBeGreaterThan(species.includes("bush") ? 0.9 : 6);
    }
});

test("sparser grass meshes hold the first tufts of the full patch", () => {
    const full = grassPatch();
    const sparse = grassPatch(0.25);
    expect(full.indices.length).toBe(TUFTS_PER_PATCH * BLADES_PER_TUFT * 3);
    // The last two vertices are the corners that give both the same bounds.
    const blades = sparse.vertices.length - 16;
    expect(sparse.vertices.slice(0, blades)).toEqual(full.vertices.slice(0, blades));
    expect(sparse.vertices.slice(blades)).toEqual(full.vertices.slice(-16));
    expect(blades).toBe((full.vertices.length - 16) / 4);
    for (let i = 0; i < full.vertices.length; i += 8) expect(Math.abs(full.vertices[i]!)).toBeLessThan(PATCH_SIZE / 2 + 0.2);
});

test("a brush finds exactly the plants under it, and the spots of those that could grow", () => {
    const { seed, size } = map.settings;
    const at: [number, number] = [trees[40]!.x, trees[40]!.z];
    const keys = new Set(spotsWithin(seed, size, at, 25));
    const under = plants.filter((p) => Math.hypot(p.x - at[0], p.z - at[1]) <= 25);
    expect(under.length).toBeGreaterThan(0);
    for (const p of plants) expect(keys.has(p.key)).toBe(under.includes(p));
    // More trees on the slider only come up on spots the brush already covers.
    const denser = placePlants(map, { ...DEFAULT_VEGETATION, trees: 1, bushes: 1 });
    for (const p of denser) if (Math.hypot(p.x - at[0], p.z - at[1]) <= 25) expect(keys.has(p.key)).toBe(true);
});

test("plants keep off ground areas and away from hedges and fences", () => {
    const yard = { points: [[0, 0], [40, 0], [40, 40], [0, 40]] as [number, number][] };
    const hedge = { type: "hedge" as const, points: [[100, 0], [100, 60]] as [number, number][] };
    const blocks = new Obstacles([], new RoadGraph(), [], [yard], [hedge]).within([-50, -50, 150, 150])!;
    expect(blocks(20, 20, "bush")).toBe(true);
    expect(blocks(42, 20, "tree")).toBe(true);
    expect(blocks(42, 20, "bush")).toBe(false);
    expect(blocks(102, 30, "tree")).toBe(true);
    expect(blocks(70, 30, "tree")).toBe(false);
});

test("a patch of grass is only left out where none of its blades would stand", () => {
    const ground = Ground.create();
    const { cover, areas } = ground;
    cover.reset(map.settings.size);
    areas.reset(map.settings.size);
    const field = { id: 5, points: [[-203, -151], [110, -180], [90, 60], [-190, 40]], crop: null, soil: "worked", growth: null } as unknown as Field;
    coverField(cover, field, map);
    // A yard of 60 by 60 m, with distances as the areas plugin stores them.
    for (let j = 0; j < 120; j++)
        for (let i = 0; i < 120; i++) {
            const [ci, cj] = [cover.cell(200 + i), cover.cell(100 + j)];
            const away = Math.max(Math.abs(i - 60), Math.abs(j - 60)) - 30;
            areas.ensure(ci >> 6, cj >> 6).data[((cj & 63) * 64 + (ci & 63)) * 4 + 1] = encodeRoad(away);
        }
    const { vertices } = grassPatch();
    const low = SEA_LEVEL + map.settings.beachHeight;
    /** What the shader has grow at a point, but for steepness. */
    const grows = (x: number, z: number) => {
        const [i, j] = [cover.cell(x), cover.cell(z)];
        const inside = Math.max(Math.abs(x), Math.abs(z)) <= map.settings.size / 2;
        return inside && !(cover.get(i, j) & FIELD_ID) && [0, 1, 2, 3].every((c) => decodeRoad(areas.get(i, j, c)) > 0.1) && heightAt(map, x, z) > low && heightAt(map, x, z) < SEA_LEVEL + map.settings.rockLine;
    };
    let left = 0;
    let shown = 0;
    for (let z = -480; z <= 480; z += PATCH_SIZE)
        for (let x = -480; x <= 480; x += PATCH_SIZE) {
            if (mayGrow(map, ground, x, z)) {
                shown++;
                continue;
            }
            left++;
            for (let v = 0; v < vertices.length; v += 24)
                for (const [a, b] of [[vertices[v]!, vertices[v + 2]!], [-vertices[v + 2]!, vertices[v]!]] as const) if (grows(x + a, z + b)) throw new Error(`grass at ${x + a}, ${z + b}`);
        }
    expect(left).toBeGreaterThan(800);
    expect(shown).toBeGreaterThan(2000);
});

test("grass thins out with distance, and shadows reach past what is looked at", () => {
    expect(grassShare(10)).toBe(1);
    expect(grassShare(180)).toBeCloseTo(0.125, 3);
    for (let distance = 12; distance < 8000; distance *= 1.13) {
        const { range, first, maps } = shadowReach(distance);
        expect(range).toBeGreaterThanOrEqual(distance * 2.4);
        expect(first).toBeGreaterThanOrEqual(distance);
        expect(first).toBeLessThan(range);
        expect(maps).toBe(distance < 69 ? 3 : 2);
    }
});
