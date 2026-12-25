import { expect, test } from "bun:test";
import { RoadGraph } from "../roads/graph";
import { VehicleBarn } from "../structures/barn";
import { DEFAULT_SETTINGS, generateHeightmap, heightAt, PRESETS, SEA_LEVEL } from "../terrain/generate";
import { growthBlocker } from ".";
import { BLADES_PER_TUFT, grassPatch, PATCH_SIZE, plantMesh, TUFTS_PER_PATCH } from "./meshes";
import { DEFAULT_VEGETATION, placePlants, riseAt } from "./placement";

const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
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

test("editing the ground only changes the plants there", () => {
    const [hx, hz] = [trees[0]!.x, trees[0]!.z];
    const n = Math.sqrt(map.heights.length);
    const heights = map.heights.map((h, k) => {
        const x = ((k % n) / (n - 1) - 0.5) * map.settings.size;
        const z = (Math.floor(k / n) / (n - 1) - 0.5) * map.settings.size;
        return Math.hypot(x - hx, z - hz) < 10 ? SEA_LEVEL - 2 : h;
    });
    const after = new Set(placePlants({ ...map, heights }, DEFAULT_VEGETATION).map((p) => p.key));
    expect(after.has(trees[0]!.key)).toBe(false);
    // Water distance is unchanged here, so everything out of reach of the pit stays.
    for (const p of plants) if (Math.hypot(p.x - hx, p.z - hz) > 12) expect(after.has(p.key)).toBe(true);
});

test("fields, roads, buildings and barn yards stay clear", () => {
    const field = { points: [[-60, -60], [-20, -60], [-20, -20], [-60, -20]] as [number, number][] };
    const roads = new RoadGraph();
    roads.addRoad([[0, -100], [0, 100]], "asphalt-road");
    const barn = new VehicleBarn();
    barn.position = [50, 40];
    barn.heading = Math.PI / 2;
    const blocked = growthBlocker([field], roads, [barn]);
    expect(blocked(-40, -40, "tree")).toBe(true);
    expect(blocked(-18, -40, "tree")).toBe(true); // crown would overhang the field
    expect(blocked(-18, -40, "bush")).toBe(false);
    expect(blocked(5, 0, "tree")).toBe(true);
    expect(blocked(50, 40, "bush")).toBe(true);
    expect(blocked(70, 40, "tree")).toBe(true); // the yard, in front (+x)
    expect(blocked(30, 40, "tree")).toBe(false); // behind it
    for (const p of placePlants(map, { trees: 1, bushes: 1, grass: 1 }, blocked)) expect(blocked(p.x, p.z, p.kind)).toBe(false);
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
    expect(sparse.vertices).toEqual(full.vertices.slice(0, sparse.vertices.length));
    expect(sparse.vertices.length).toBe(full.vertices.length / 4);
    for (let i = 0; i < full.vertices.length; i += 8) expect(Math.abs(full.vertices[i]!)).toBeLessThan(PATCH_SIZE / 2 + 0.2);
});
