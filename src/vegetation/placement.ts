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

/** Meters between the cells a tree may grow in; bigger maps space them out to stay under MAX_CELLS. */
export const TREE_SPACING = 4;
export const BUSH_SPACING = 4.5;
/** Most cells per side of the map, for each kind of plant. */
export const MAX_CELLS = 150;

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

/** Ground slope at a point, as rise over run. */
export function riseAt(map: Heightmap, x: number, z: number): number {
    const probe = 0.75;
    const dx = heightAt(map, x + probe, z) - heightAt(map, x - probe, z);
    const dz = heightAt(map, x, z + probe) - heightAt(map, x, z - probe);
    return Math.hypot(dx, dz) / (2 * probe);
}

/**
 * Where trees and bushes grow: forests from their own noise mask, with a few lone trees in the open;
 * bushes along forest edges and near water, and scattered thinly elsewhere. Nothing grows on beaches,
 * above the rock line, on steep ground, or where `blocked` says so (fields, roads, buildings).
 *
 * Each cell decides for itself from the seed, so editing the ground or building somewhere only changes
 * the plants there.
 */
export function placePlants(
    map: Heightmap,
    settings: VegetationSettings,
    blocked: (x: number, z: number, kind: PlantKind) => boolean = () => false,
): Plant[] {
    const { seed, size } = map.settings;
    const noise = new Perlin((seed ^ 0x5eed7ee5) >>> 0);
    const forest = (x: number, z: number) => noise.fbm(x / 48 + 71.3, z / 48 - 38.9, 3);
    // Coverage means "this share of the map", as for the terrain's own masks: threshold at the percentile.
    const samples = new Float64Array(64 * 64);
    for (let k = 0; k < samples.length; k++)
        samples[k] = forest((((k % 64) + 0.5) / 64 - 0.5) * size, ((Math.floor(k / 64) + 0.5) / 64 - 0.5) * size);
    samples.sort();
    const threshold = samples[Math.round((1 - Math.max(0, Math.min(1, settings.trees))) * (samples.length - 1))]!;

    const low = SEA_LEVEL + map.settings.beachHeight + 0.5;
    const high = SEA_LEVEL + map.settings.rockLine;
    const plants: Plant[] = [];
    const scatter = (
        kind: PlantKind,
        spacing: number,
        chance: (x: number, z: number) => number,
        species: (pick: number, altitude: number) => Species,
    ) => {
        const cells = Math.min(MAX_CELLS, Math.floor(size / spacing));
        const cell = size / cells;
        const base = kind === "tree" ? 0 : MAX_CELLS * MAX_CELLS;
        for (let j = 0; j < cells; j++)
            for (let i = 0; i < cells; i++) {
                const hash = (salt: number) => cellHash(seed, i, j, salt + (kind === "tree" ? 0 : 16));
                const x = (i + 0.5 + (hash(0) - 0.5) * 0.8) * cell - size / 2;
                const z = (j + 0.5 + (hash(1) - 0.5) * 0.8) * cell - size / 2;
                if (hash(2) >= chance(x, z)) continue;
                const y = heightAt(map, x, z);
                if (y < low || y > high || riseAt(map, x, z) > MAX_RISE[kind] || blocked(x, z, kind)) continue;
                plants.push({
                    key: base + j * cells + i,
                    kind,
                    species: species(hash(3), (y - low) / Math.max(1, high - low)),
                    x,
                    y,
                    z,
                    angle: hash(4) * Math.PI * 2,
                    scale: 0.75 + hash(5) * 0.5,
                });
            }
    };

    if (settings.trees > 0)
        scatter(
            "tree",
            TREE_SPACING,
            (x, z) => 0.012 + 0.75 * smoothstep(threshold - 0.02, threshold + 0.06, forest(x, z)),
            // Broadleaf forest in the lowlands, spruce toward the rock line.
            (pick, altitude) => {
                const spruce = 0.12 + 0.88 * smoothstep(0.3, 0.7, altitude);
                if (pick < spruce) return "spruce";
                return (pick - spruce) / (1 - spruce) < 0.3 ? "birch" : "oak";
            },
        );
    if (settings.bushes > 0)
        scatter(
            "bush",
            BUSH_SPACING,
            (x, z) => {
                const edge = 1 - smoothstep(0.02, 0.1, Math.abs(forest(x, z) - threshold));
                const shore = 1 - smoothstep(5, 14, waterDistanceAt(map, x, z));
                return settings.bushes * (0.05 + 0.5 * (settings.trees > 0 ? edge : 0) + 0.3 * shore);
            },
            (pick) => (pick < 0.3 ? "flowering-bush" : "bush"),
        );
    return plants;
}

function waterDistanceAt(map: Heightmap, x: number, z: number): number {
    const n = Math.sqrt(map.waterDistance.length);
    const index = (v: number) => Math.max(0, Math.min(n - 1, Math.round((v / map.settings.size + 0.5) * (n - 1))));
    return map.waterDistance[index(z) * n + index(x)]!;
}
