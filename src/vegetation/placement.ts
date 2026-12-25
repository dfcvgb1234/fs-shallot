import { type Heightmap, heightAt, SEA_LEVEL } from "../terrain/generate";
import { Perlin } from "../terrain/noise";

/** What the Vegetation sliders edit, each from 0 (none) to 1. */
export interface VegetationSettings {
    /** share of the map under forest */
    trees: number;
    bushes: number;
    grass: number;
}

export const DEFAULT_VEGETATION: VegetationSettings = { trees: 0.18, bushes: 0.5, grass: 0.7 };

export type PlantKind = "tree" | "bush";
export type Species = "oak" | "birch" | "spruce" | "bush" | "flowering-bush";

export interface Plant {
    /** the grid cell it grows in, unique across the map: the same plant keeps its key when others come or go */
    key: number;
    kind: PlantKind;
    species: Species;
    x: number;
    y: number;
    z: number;
    /** radians around the vertical */
    angle: number;
    scale: number;
}

/** Side of the cells that may each hold one tree and one bush, in meters. */
export const PLANT_CELL = 7.5;

/** Cells to place plants in, from (i0, j0) up to but not including (i1, j1). */
export interface CellRange {
    i0: number;
    j0: number;
    i1: number;
    j1: number;
}

/** Steepest ground a plant grows on, as rise over run. */
const MAX_RISE: Record<PlantKind, number> = { tree: 0.6, bush: 0.75 };

const smoothstep = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

/** A hash of a cell to [0, 1); `salt` picks one of its independent values. */
export function cellHash(seed: number, i: number, j: number, salt: number): number {
    let h = (seed ^ Math.imul(i + 1, 0x9e3779b1) ^ Math.imul(j + 1, 0x85ebca77) ^ Math.imul(salt + 1, 0xc2b2ae3d)) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const SALT: Record<PlantKind, number> = { tree: 0, bush: 16 };

/** Where in its cell a plant of a kind would stand, whether or not one grows there, and its key. */
export function plantSpot(
    seed: number,
    cells: number,
    i: number,
    j: number,
    kind: PlantKind,
): { key: number; x: number; z: number } {
    return {
        key: (j * cells + i) * 2 + (kind === "tree" ? 0 : 1),
        x: (i + 0.5 + (cellHash(seed, i, j, SALT[kind]) - 0.5) * 0.85 - cells / 2) * PLANT_CELL,
        z: (j + 0.5 + (cellHash(seed, i, j, SALT[kind] + 1) - 0.5) * 0.85 - cells / 2) * PLANT_CELL,
    };
}

/** Keys of the plants that would stand within `radius` of a ground point, whether or not they grow there now. */
export function spotsWithin(seed: number, size: number, [x, z]: readonly [number, number], radius: number): number[] {
    const cells = cellsAcross(size);
    const cell = (v: number) => Math.max(0, Math.min(cells - 1, Math.floor(v / PLANT_CELL + cells / 2)));
    const out: number[] = [];
    for (let j = cell(z - radius); j <= cell(z + radius); j++)
        for (let i = cell(x - radius); i <= cell(x + radius); i++)
            for (const kind of ["tree", "bush"] as const) {
                const spot = plantSpot(seed, cells, i, j, kind);
                if (Math.hypot(spot.x - x, spot.z - z) <= radius) out.push(spot.key);
            }
    return out;
}

/** Ground slope at a point, as rise over run. */
export function riseAt(map: Heightmap, x: number, z: number): number {
    const probe = 0.75;
    const dx = heightAt(map, x + probe, z) - heightAt(map, x - probe, z);
    const dz = heightAt(map, x, z + probe) - heightAt(map, x, z - probe);
    return Math.hypot(dx, dz) / (2 * probe);
}

/** Where forests are: trees grow where `at` is above `threshold`. */
export interface ForestMask {
    at(x: number, z: number): number;
    threshold: number;
}

/** The forest noise of a map, with the threshold at which it covers the share `trees` of it. */
export function forestMask(seed: number, size: number, trees: number): ForestMask {
    const noise = new Perlin((seed ^ 0x5eed7ee5) >>> 0);
    const at = (x: number, z: number) => noise.fbm(x / 260 + 71.3, z / 260 - 38.9, 4);
    // Coverage means "this share of the map", as for the terrain's own masks: threshold at the percentile.
    const n = 80;
    const samples = new Float64Array(n * n);
    for (let k = 0; k < samples.length; k++)
        samples[k] = at((((k % n) + 0.5) / n - 0.5) * size, ((Math.floor(k / n) + 0.5) / n - 0.5) * size);
    samples.sort();
    return { at, threshold: samples[Math.round((1 - Math.max(0, Math.min(1, trees))) * (samples.length - 1))]! };
}

/** Plant cells per side of a map. */
export function cellsAcross(size: number): number {
    return Math.floor(size / PLANT_CELL);
}

/**
 * Where trees and bushes grow: forests from their own noise mask, with a few lone trees in the open;
 * bushes along forest edges and near water, and scattered thinly elsewhere. Nothing grows on beaches,
 * above the rock line or on steep ground.
 *
 * Each cell decides for itself from the seed, so editing the ground somewhere only changes the plants there.
 * `share` keeps only that part of the plants of each kind; a smaller share is always a subset of a larger one.
 */
export function placePlants(
    map: Heightmap,
    settings: VegetationSettings,
    mask: ForestMask,
    range?: CellRange,
    share: Record<PlantKind, number> = { tree: 1, bush: 1 },
): Plant[] {
    const { seed, size } = map.settings;
    const cells = cellsAcross(size);
    const { i0, j0, i1, j1 } = range ?? { i0: 0, j0: 0, i1: cells, j1: cells };
    const low = SEA_LEVEL + map.settings.beachHeight + 1;
    const high = SEA_LEVEL + map.settings.rockLine;
    const plants: Plant[] = [];

    const treeChance = (x: number, z: number) =>
        0.006 + 0.8 * smoothstep(mask.threshold - 0.02, mask.threshold + 0.05, mask.at(x, z));
    const bushChance = (x: number, z: number) => {
        const edge = settings.trees > 0 ? 1 - smoothstep(0.01, 0.06, Math.abs(mask.at(x, z) - mask.threshold)) : 0;
        const shore = 1 - smoothstep(8, 25, waterDistanceAt(map, x, z));
        return settings.bushes * (0.05 + 0.6 * edge + 0.3 * shore);
    };
    // Broadleaf forest in the lowlands, spruce toward the rock line.
    const treeSpecies = (pick: number, altitude: number): Species => {
        const spruce = 0.12 + 0.88 * smoothstep(0.3, 0.7, altitude);
        if (pick < spruce) return "spruce";
        return (pick - spruce) / (1 - spruce) < 0.3 ? "birch" : "oak";
    };

    for (const kind of ["tree", "bush"] as const) {
        if (settings[kind === "tree" ? "trees" : "bushes"] <= 0 || share[kind] <= 0) continue;
        const salt = SALT[kind];
        for (let j = j0; j < Math.min(j1, cells); j++)
            for (let i = i0; i < Math.min(i1, cells); i++) {
                const hash = (k: number) => cellHash(seed, i, j, k + salt);
                if (hash(6) >= share[kind]) continue;
                const { key, x, z } = plantSpot(seed, cells, i, j, kind);
                if (hash(2) >= (kind === "tree" ? treeChance(x, z) : bushChance(x, z))) continue;
                const y = heightAt(map, x, z);
                if (y < low || y > high || riseAt(map, x, z) > MAX_RISE[kind]) continue;
                plants.push({
                    key,
                    kind,
                    species:
                        kind === "tree"
                            ? treeSpecies(hash(3), (y - low) / Math.max(1, high - low))
                            : hash(3) < 0.3
                              ? "flowering-bush"
                              : "bush",
                    x,
                    y,
                    z,
                    angle: hash(4) * Math.PI * 2,
                    scale: kind === "tree" ? 0.95 + hash(5) * 0.6 : 0.8 + hash(5) * 0.6,
                });
            }
    }
    return plants;
}

function waterDistanceAt(map: Heightmap, x: number, z: number): number {
    const n = Math.sqrt(map.waterDistance.length);
    const index = (v: number) => Math.max(0, Math.min(n - 1, Math.round((v / map.settings.size + 0.5) * (n - 1))));
    return map.waterDistance[index(z) * n + index(x)]!;
}
