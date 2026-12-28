import {
    eulerToQuat,
    type MeshHandle,
    Meshes,
    MeshInstance,
    MeshMaterial,
    NotShadowCaster,
    type Plugin,
    Transform,
    type World,
} from "@dylanebert/shallot";
import type { MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import { seasonShown } from "../seasons";
import { Areas, AreasPlugin } from "../areas";
import { Barriers, BarriersPlugin } from "../barriers";
import { Fields, FieldsPlugin } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Intake, planned } from "../planning/intake";
import { mayChange } from "../countryside/land";
import { Roads, RoadsPlugin } from "../roads";
import { RtsCamera, RtsCameraPlugin } from "../rts-camera";
import { Structures, StructuresPlugin } from "../structures";
import { decodeRoad, FIELD_ID, Ground, heightAt, type Heightmap, SEA_LEVEL, shownMap, Terrain, TerrainPlugin } from "../terrain";
import {
    CLEARED_SIZE,
    ClearedTexture,
    GRASS_DEFAULTS,
    GRASS_FAR,
    GrassMaterial,
    GrassMaterialPlugin,
    grassShare,
    PLANT_DEFAULTS,
    PlantMaterial,
    PlantMaterialPlugin,
} from "./materials";
import { grassPatch, PATCH_SIZE, plantMesh } from "./meshes";
import { Obstacles } from "./obstacles";
import { addPlantedMeshes, Planted, syncPlanted, uprootPlanted } from "./planted";
import {
    cellsAcross,
    DEFAULT_VEGETATION,
    type ForestMask,
    forestMask,
    PLANT_CELL,
    type Plant,
    placePlants,
    type Species,
    spotsWithin,
    type VegetationSettings,
} from "./placement";

export * from "./placement";
export * from "./planted";

/** Plant cells along a side of a tile, the square of ground whose plants are placed and thinned together. */
const TILE_CELLS = 16;
const TILE = TILE_CELLS * PLANT_CELL;
/**
 * How a tile's plants are drawn by its distance from the camera, in meters: the share of them, and how much
 * larger those are, so a distant forest still looks like one. This bounds the plants drawn on any map.
 */
const LEVELS = [
    { until: 350, tree: 1, bush: 1, scale: 1 },
    { until: 700, tree: 0.45, bush: 0.35, scale: 1.25 },
    { until: 1400, tree: 0.16, bush: 0, scale: 1.7 },
    { until: Infinity, tree: 0.05, bush: 0, scale: 2.4 },
] as const;

/** Grass patches per side of the square that follows the camera's focus. */
export const PATCHES = 28;
/** Share of the tufts in each grass mesh, densest first; far patches use the sparser ones. */
const GRASS_SHARES = [1, 0.75, 0.55, 0.4, 0.29, 0.21, 0.15, 0.12];
/** Shapes per species, picked per plant; one more, simpler, is for distant plants. */
const VARIANTS = 2;

interface Grown extends Plant {
    entity: number;
    level: number;
}

interface Tile {
    level: number;
    /** what grows here if nothing is built */
    plants: Plant[];
    /** keys of the plants that stand */
    standing: number[];
    /** whether something was built near it when last looked at */
    obstructed: boolean;
}

/** A tile that is to be drawn at another level of detail, or looked at again. */
interface Change {
    tile: Tile;
    level: number;
    ti: number;
    tj: number;
    /** its low corner */
    x0: number;
    z0: number;
    distance: number;
}

export const Vegetation = {
    create: () => ({
        /** what the sliders edit, through `setVegetation` */
        settings: { ...DEFAULT_VEGETATION } as VegetationSettings,
        /** every tree and bush drawn, by key */
        plants: new Map<number, Grown>(),
        tiles: [] as Tile[],
        mask: null as ForestMask | null,
        obstacles: null as Obstacles | null,
        /** keys of the plants cleared by hand, and the map (seed and size) they were cleared on */
        cleared: new Set<number>(),
        clearedOn: "",
        meshes: new Map<Species, MeshHandle[]>(),
        plantMaterial: null as MaterialHandle | null,
        grassMaterial: null as MaterialHandle | null,
        grassMeshes: [] as MeshHandle[],
        /** one entity per grass patch, and the patch and mesh it shows */
        patches: [] as { entity: number; i: number; j: number; lod: number; /** height of the ground there, and that it was last put at */ y: number; at: number; /** see `mayGrow` */ grows: boolean }[],
        /** what the forest mask, plants, obstacles, heights, grass and cleared ground were last updated for */
        maskFor: "",
        groundFor: "",
        obstaclesFor: "",
        /** the versions of what is built that `obstaclesFor` was put together from */
        builtFor: "",
        /** entities of plants that are gone, hidden, for the next ones to stand */
        spare: [] as number[],
        /** where the camera was in the last frame */
        lastEye: [Infinity, 0, 0] as [number, number, number],
        eye: [Infinity, 0, 0] as [number, number, number],
        /** whether some tiles have to be looked at again though nothing else changed */
        recheck: false,
        shape: -1,
        grassFor: "",
        /** the ground that was last looked at for where grass grows, and frames to go on looking */
        grownFor: "",
        lookAgain: 0,
        clearedFor: "",
    }),
};

/** Change how much grows. */
export function setVegetation(world: World, settings: Partial<VegetationSettings>): void {
    const state = world.resource(Vegetation);
    for (const [key, value] of Object.entries(settings) as [keyof VegetationSettings, number][])
        state.settings[key] = Math.max(0, Math.min(1, value));
}

/**
 * Remove every tree and bush within `radius` of a ground point, planted or grown. Nothing grows there again until
 * `restorePlants`, a new seed or another map size.
 */
export function clearPlants(world: World, at: readonly [number, number], radius: number): void {
    const map = world.resource(Terrain).map;
    if (!map) return;
    if (world.resource(Intake).take) {
        // Only what stands and isn't in the plan yet.
        const { cleared } = world.resource(Intake);
        const plants = new Map(plantsWithin(world, map, at, radius).filter(([key, at]) => !cleared.has(key) && mayChange(world, ...at)));
        if (plants.size > 0) planned(world, { kind: "clear", plants });
        return;
    }
    uprootPlanted(world, (p) => Math.hypot(p.x - at[0], p.z - at[1]) <= radius);
    clearSpots(world, map, spotsWithin(map.settings.seed, map.settings.size, at, radius));
}

/** Remove exactly these plants, by the keys a "clear" spec has them under. */
export function clearPlanned(world: World, plants: Iterable<string>): void {
    const { map } = world.resource(Terrain);
    if (!map) return;
    const wild: number[] = [];
    const planted = new Set<number>();
    for (const key of plants) {
        const [kind, id] = key.split(" ");
        if (kind === "wild") wild.push(Number(id));
        else planted.add(Number(id));
    }
    uprootPlanted(world, (p) => planted.has(p.id));
    clearSpots(world, map, wild);
}

function clearSpots(world: World, map: Heightmap, keys: readonly number[]): void {
    const state = world.resource(Vegetation);
    resetCleared(world, map);
    const cells = cellsAcross(map.settings.size);
    const across = Math.ceil(cells / TILE_CELLS);
    for (const key of keys) {
        if (state.cleared.has(key)) continue;
        state.cleared.add(key);
        const cell = key >> 1;
        const i = cell % cells;
        const tile = state.tiles[Math.floor((cell - i) / cells / TILE_CELLS) * across + Math.floor(i / TILE_CELLS)];
        if (tile) tile.level = -1;
        state.recheck = true;
    }
}

/** Every tree and bush that stands within `radius` of a ground point, however few of them are drawn from here. */
function plantsWithin(world: World, map: Heightmap, [x, z]: readonly [number, number], radius: number): [string, Point2][] {
    const state = world.resource(Vegetation);
    const near = (p: { x: number; z: number }) => Math.hypot(p.x - x, p.z - z) <= radius;
    const cells = cellsAcross(map.settings.size);
    const cell = (v: number) => Math.max(0, Math.min(cells, Math.floor(v / PLANT_CELL + cells / 2)));
    const range = { i0: cell(x - radius), j0: cell(z - radius), i1: cell(x + radius) + 1, j1: cell(z + radius) + 1 };
    range.i1 = Math.min(cells, range.i1);
    range.j1 = Math.min(cells, range.j1);
    const blocked = state.obstacles?.within([x - radius, z - radius, x + radius, z + radius]);
    const wild = state.mask ? placePlants(map, state.settings, state.mask, range) : [];
    return [
        ...wild
            .filter((p) => near(p) && !state.cleared.has(p.key) && !blocked?.(p.x, p.z, p.kind))
            .map((p): [string, Point2] => [`wild ${p.key}`, [p.x, p.z]]),
        ...world.resource(Planted).list.filter((p) => near(p) && !p.covered).map((p): [string, Point2] => [`planted ${p.id}`, [p.x, p.z]]),
    ];
}

/** Let everything cleared by hand grow back; what was planted by hand and cleared is gone. */
export function restorePlants(world: World): void {
    const state = world.resource(Vegetation);
    if (state.cleared.size === 0) return;
    state.cleared.clear();
    for (const tile of state.tiles) tile.level = -1;
    state.recheck = true;
}

/** Forget what was cleared on another map. */
function resetCleared(world: World, map: Heightmap): void {
    const state = world.resource(Vegetation);
    const on = [map.settings.seed, map.settings.size].join();
    if (on === state.clearedOn) return;
    state.clearedOn = on;
    state.cleared.clear();
}

/** The middle of the tile with the most trees and bushes for how many of them are drawn, or null without any. */
export function densestForest(world: World): Point2 | null {
    const { tiles } = world.resource(Vegetation);
    const across = Math.sqrt(tiles.length);
    let [best, most] = [-1, 0];
    for (const [k, { level, standing }] of tiles.entries()) {
        const grown = level < 0 ? 0 : standing.length / LEVELS[level]!.tree;
        if (grown > most) [best, most] = [k, grown];
    }
    return best < 0 ? null : [((best % across) + 0.5 - across / 2) * TILE, (Math.floor(best / across) + 0.5 - across / 2) * TILE];
}

function eyeOf(world: World): [number, number, number] {
    const { camera } = world.resource(RtsCamera);
    const { x, y, z } = world.storage(Transform).translation;
    return [x.get(camera), y.get(camera), z.get(camera)];
}

/** Hidden plants kept to stand again elsewhere, at most: making one costs more than moving it. */
const MOST_SPARE = 2000;
/** Milliseconds a frame for tiles that only change how much of them is drawn, and tiles that change however long it takes. */
const TILE_TIME = 0.8;
const LEAST_TILES = 1;
/** Meters the camera moves in a frame only when it is put elsewhere: then everything is changed at once. */
const JUMP = 1500;

/** Stand these plants on a tile in place of what it had, keeping the entities of those that stay. */
function plantTile(world: World, tile: Tile, plants: readonly Plant[]): void {
    const state = world.resource(Vegetation);
    const transform = world.storage(Transform);
    const ground = shownMap(world)!;
    const wanted = new Set(plants.map((p) => p.key));
    for (const key of tile.standing) {
        if (wanted.has(key)) continue;
        const { entity } = state.plants.get(key)!;
        if (state.spare.length < MOST_SPARE) {
            state.spare.push(entity);
            transform.translation.set(entity, 0, -1e4, 0);
        } else world.destroy(entity);
        state.plants.delete(key);
    }
    tile.standing = [...wanted];
    for (const plant of plants) {
        const meshes = state.meshes.get(plant.species)!;
        const mesh = meshes[tile.level > 0 ? VARIANTS : plant.key % 4 >> 1]!;
        const old = state.plants.get(plant.key);
        const kept = old?.entity ?? state.spare.pop();
        const entity = kept ?? world.create();
        if (kept === undefined) {
            world.add(entity, Transform);
            world.add(entity, MeshInstance, { mesh });
            world.add(entity, MeshMaterial, state.plantMaterial!);
        } else world.storage(MeshInstance).mesh.set(entity, mesh);
        const scale = plant.scale * LEVELS[tile.level]!.scale;
        transform.rotation.set(entity, ...eulerToQuat(0, plant.angle, 0));
        transform.scale.set(entity, scale, scale, scale);
        const y = heightAt(ground, plant.x, plant.z);
        transform.translation.set(entity, plant.x, y, plant.z);
        state.plants.set(plant.key, { ...plant, y, entity, level: tile.level });
    }
}

/** Bring every tile's plants up to date with the ground, what is built, and the camera's distance. */
function syncPlants(world: World, map: Heightmap): void {
    const state = world.resource(Vegetation);
    const terrain = world.resource(Terrain);
    const { seed, size, beachHeight, rockLine } = map.settings;
    const { trees, bushes } = state.settings;

    resetCleared(world, map);
    const maskFor = [seed, size, trees].join();
    if (maskFor !== state.maskFor) {
        state.maskFor = maskFor;
        state.mask = forestMask(seed, size, trees);
    }
    const groundFor = [maskFor, bushes, beachHeight, rockLine, terrain.version, terrain.settled].join();
    const regrow = groundFor !== state.groundFor;
    state.groundFor = groundFor;

    const structures = world.resource(Structures).list;
    const fields = world.resource(Fields).list;
    const graph = world.resource(Roads).graph;
    const [fieldsNow, structuresNow, areas, barriers] = [world.resource(Fields), world.resource(Structures), world.resource(Areas), world.resource(Barriers)];
    const builtFor = `${fieldsNow.version} ${fields.length} ${structuresNow.version} ${structures.length} ${graph.version} ${areas.version} ${areas.list.length} ${barriers.version} ${barriers.list.length}`;
    // Versions go up for many things that move nothing: whether anything did is only worked out then.
    const obstaclesFor = builtFor === state.builtFor ? state.obstaclesFor : [
        fields.map((f) => `${f.id}@${f.points[0]}`).join(";"),
        structures.map((s) => `${s.id}@${s.position}/${s.heading}`).join(";"),
        graph.version,
        world.resource(Areas).list.map((a) => a.id).join(),
        world.resource(Barriers).list.map((b) => b.id).join(),
    ].join("|");
    state.builtFor = builtFor;
    const rebuilt = obstaclesFor !== state.obstaclesFor || !state.obstacles;
    if (rebuilt) {
        state.obstaclesFor = obstaclesFor;
        state.obstacles = new Obstacles(fields, graph, structures, world.resource(Areas).list, world.resource(Barriers).list);
    }

    const eye = eyeOf(world);
    const moved = Math.hypot(eye[0] - state.eye[0], eye[1] - state.eye[1], eye[2] - state.eye[2]) > 10;
    const jumped = Math.hypot(eye[0] - state.lastEye[0], eye[1] - state.lastEye[1], eye[2] - state.lastEye[2]) > JUMP;
    state.lastEye = eye;
    if (!regrow && !rebuilt && !moved && !state.recheck) return;
    state.recheck = false;
    state.eye = eye;

    const cells = cellsAcross(size);
    const across = Math.ceil(cells / TILE_CELLS);
    if (state.tiles.length !== across * across) {
        // Another map size: start over.
        for (const plant of state.plants.values()) world.destroy(plant.entity);
        state.plants.clear();
        state.tiles = Array.from({ length: across * across }, () => ({ level: -1, plants: [], standing: [], obstructed: false }));
    }
    const above = Math.max(0, eye[1] - heightAt(map, eye[0], eye[2]));
    const corner = (-cells / 2) * PLANT_CELL;
    /** Stand on a tile what grows there at a level of detail. */
    const grow = ({ tile, level, ti, tj, x0, z0 }: Change, fresh: boolean) => {
        if (fresh) {
            tile.level = level;
            const range = { i0: ti * TILE_CELLS, j0: tj * TILE_CELLS, i1: (ti + 1) * TILE_CELLS, j1: (tj + 1) * TILE_CELLS };
            tile.plants = placePlants(map, state.settings, state.mask!, range, LEVELS[level]!);
            if (state.cleared.size > 0) tile.plants = tile.plants.filter((p) => !state.cleared.has(p.key));
        }
        const blocked = state.obstacles!.within([x0, z0, x0 + TILE, z0 + TILE]);
        if (fresh || blocked || tile.obstructed)
            plantTile(world, tile, blocked ? tile.plants.filter((p) => !blocked(p.x, p.z, p.kind)) : tile.plants);
        tile.obstructed = blocked !== null;
    };
    const later: Change[] = [];
    for (const [k, tile] of state.tiles.entries()) {
        const ti = k % across;
        const tj = Math.floor(k / across);
        const x0 = corner + ti * TILE;
        const z0 = corner + tj * TILE;
        const dx = Math.max(0, x0 - eye[0], eye[0] - x0 - TILE);
        const dz = Math.max(0, z0 - eye[2], eye[2] - z0 - TILE);
        const distance = Math.hypot(dx, above, dz);
        const level = LEVELS.findIndex((l) => distance < l.until);
        const fresh = regrow || level !== tile.level;
        // What was cleared or never stood can't wait; the rest changes little by little, the nearest first.
        if (fresh && !regrow && !rebuilt && !jumped && tile.level >= 0) later.push({ tile, level, ti, tj, x0, z0, distance });
        else if (fresh || rebuilt) grow({ tile, level, ti, tj, x0, z0, distance }, fresh);
    }
    later.sort((a, b) => a.distance - b.distance);
    const from = performance.now();
    for (const [n, change] of later.entries()) {
        if (n >= LEAST_TILES && performance.now() - from > TILE_TIME) {
            state.recheck = true;
            break;
        }
        grow(change, true);
    }
}

/** Mid-stroke, plants ride the ground; which of them can stay is decided when the stroke ends. */
function ridePlants(world: World, map: Heightmap): void {
    const { translation } = world.storage(Transform);
    for (const plant of world.resource(Vegetation).plants.values()) {
        const y = heightAt(map, plant.x, plant.z);
        if (y === plant.y) continue;
        plant.y = y;
        translation.set(plant.entity, plant.x, y, plant.z);
    }
}

/** Low corner of the cleared texture's window for the camera's focus: it moves in steps of a grass patch. */
function clearedCorner(world: World): [number, number] {
    const { shownX, shownZ } = world.resource(RtsCamera);
    const at = (v: number) => Math.round(v / PATCH_SIZE) * PATCH_SIZE - CLEARED_SIZE / 2;
    return [at(shownX), at(shownZ)];
}

/** Mark the ground under buildings near the camera, where the grass shader grows nothing. */
function uploadCleared(world: World): void {
    const state = world.resource(Vegetation);
    const texture = world.resource(ClearedTexture).texture;
    const [x0, z0] = clearedCorner(world);
    const key = `${x0},${z0},${state.obstaclesFor}`;
    if (!texture || key === state.clearedFor) return;
    state.clearedFor = key;
    const cleared = new Float32Array(CLEARED_SIZE * CLEARED_SIZE);
    for (const s of world.resource(Structures).list) {
        const reach = Math.hypot(s.width, s.depth) / 2 + 2;
        const clamp = (v: number) => Math.max(0, Math.min(CLEARED_SIZE, Math.floor(v)));
        for (let j = clamp(s.position[1] - reach - z0); j < clamp(s.position[1] + reach - z0); j++)
            for (let i = clamp(s.position[0] - reach - x0); i < clamp(s.position[0] + reach - x0); i++)
                // Past the walls, for the floor's edge and leaning blades.
                if (s.contains(x0 + i + 0.5, z0 + j + 0.5, 1)) cleared[j * CLEARED_SIZE + i] = 1;
    }
    world.gpu.device.queue.writeTexture(
        { texture },
        cleared,
        { bytesPerRow: CLEARED_SIZE * 4 },
        [CLEARED_SIZE, CLEARED_SIZE],
    );
}

/** The number `from` or up to a whole square of patches more that is always the same place's, `k`, in it. */
const around = (from: number, k: number): number => from + ((((k - from) % PATCHES) + PATCHES) % PATCHES);

/** What a patch of grass needs to know of the ground: see `Ground`. */
type GroundGrids = Pick<ReturnType<typeof Ground.create>, "cover" | "areas">;

/**
 * Whether the grass shader may grow anything on the patch around (x, z). Not where all of it is in fields or on surfaced areas, below
 * the grass or above it: its thousands of blades would all shrink to nothing. When in doubt it may.
 */
export function mayGrow(map: Heightmap, { cover, areas }: GroundGrids, x: number, z: number): boolean {
    // Blades stand up to 16 cm outside the patch.
    const reach = PATCH_SIZE / 2 + 0.2;
    let lowest = Infinity;
    let highest = -Infinity;
    for (let dz = -reach; dz <= reach + 0.01; dz += reach / 2)
        for (let dx = -reach; dx <= reach + 0.01; dx += reach / 2) {
            const y = heightAt(map, x + dx, z + dz);
            lowest = Math.min(lowest, y);
            highest = Math.max(highest, y);
        }
    // The ground between these points can be a little higher or lower.
    if (highest + 1.5 < SEA_LEVEL + map.settings.beachHeight || lowest - 1.5 > SEA_LEVEL + map.settings.rockLine) return false;
    for (let j = cover.cell(z - reach); j <= cover.cell(z + reach); j++)
        for (let i = cover.cell(x - reach); i <= cover.cell(x + reach); i++) {
            if (cover.get(i, j) & FIELD_ID) continue;
            // The shader has grass from 10 cm outside an area on.
            if ([0, 1, 2, 3].some((channel) => decodeRoad(areas.get(i, j, channel)) < 0.05)) continue;
            return true;
        }
    return false;
}

/** Lay the grass patches on a fixed world grid around the camera's focus, and pick each one's mesh. */
function layGrass(world: World, map: Heightmap): void {
    const state = world.resource(Vegetation);
    const camera = world.resource(RtsCamera);
    const terrain = world.resource(Terrain);
    const eye = eyeOf(world);
    const ci = Math.round(camera.shownX / PATCH_SIZE);
    const cj = Math.round(camera.shownZ / PATCH_SIZE);
    const on = state.settings.grass > 0;
    const ground = world.resource(Ground);
    // Fields and areas are laid on the ground a little before or after this in the frame they change: look once more in the next ones.
    const groundFor = `${terrain.shape} ${terrain.version} ${terrain.settled} ${ground.areas.version} ${state.obstaclesFor}`;
    if (groundFor !== state.grownFor) {
        state.grownFor = groundFor;
        state.lookAgain = 3;
    }
    const again = state.lookAgain > 0;
    if (again) state.lookAgain--;
    const key = [ci, cj, ...eye.map((v) => Math.round(v / 2)), on].join();
    if (key === state.grassFor && !again) return;
    state.grassFor = key;
    const transform = world.storage(Transform);
    const instance = world.storage(MeshInstance);
    const reach = map.settings.size / 2 + PATCH_SIZE / 2;
    for (const [k, patch] of state.patches.entries()) {
        // Each entity keeps its place in the world until the square has moved past it.
        const i = around(ci - PATCHES / 2, k % PATCHES);
        const j = around(cj - PATCHES / 2, Math.floor(k / PATCHES));
        const x = i * PATCH_SIZE;
        const z = j * PATCH_SIZE;
        const moved = i !== patch.i || j !== patch.j;
        if (moved || again) {
            patch.y = heightAt(map, x, z);
            patch.grows = mayGrow(map, ground, x, z);
        }
        const distance = Math.hypot(x - eye[0], patch.y - eye[1], z - eye[2]) - PATCH_SIZE;
        // Hidden patches wait far below the map, where they are culled.
        const y = on && patch.grows && Math.abs(x) < reach && Math.abs(z) < reach && distance < GRASS_FAR ? patch.y : -1e4;
        if (moved || y !== patch.at) {
            patch.at = y;
            transform.translation.set(patch.entity, x, y, z);
        }
        const share = grassShare(distance);
        let lod = 0;
        while (lod + 1 < GRASS_SHARES.length && GRASS_SHARES[lod + 1]! >= share) lod++;
        if (lod !== patch.lod) {
            patch.lod = lod;
            instance.mesh.set(patch.entity, state.grassMeshes[lod]!);
        }
        if (moved) {
            patch.i = i;
            patch.j = j;
            // Quarter turns per grid square, so the same patch doesn't show as a repeating pattern.
            const turn = (((i * 7 + j * 13) ^ (i * j)) & 3) * (Math.PI / 2);
            transform.rotation.set(patch.entity, ...eulerToQuat(0, turn, 0));
        }
    }
}

export const VegetationPlugin: Plugin = {
    name: "Vegetation",
    dependencies: [
        TerrainPlugin,
        FieldsPlugin,
        AreasPlugin,
        BarriersPlugin,
        RoadsPlugin,
        StructuresPlugin,
        RtsCameraPlugin,
        PlantMaterialPlugin,
        GrassMaterialPlugin,
    ],
    initialize(world) {
        const state = world.resource(Vegetation);
        const meshes = world.resource(Meshes);
        const cleared = world.gpu.device.createTexture({
            label: "cleared of grass",
            size: [CLEARED_SIZE, CLEARED_SIZE],
            format: "r32float",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        world.own(cleared);
        world.resource(ClearedTexture).texture = cleared;

        for (const species of ["oak", "birch", "spruce", "bush", "flowering-bush"] as const)
            state.meshes.set(species, [
                ...Array.from({ length: VARIANTS }, (_, v) => meshes.add({ name: `${species} ${v}`, ...plantMesh(species, v) })),
                meshes.add({ name: `${species} far`, ...plantMesh(species, 0, true) }),
            ]);
        state.plantMaterial = world.resource(PlantMaterial).add(PLANT_DEFAULTS);
        addPlantedMeshes(world, state.meshes, state.plantMaterial);

        state.grassMeshes = GRASS_SHARES.map((share) => meshes.add({ name: `grass ${share}`, ...grassPatch(share) }));
        state.grassMaterial = world.resource(GrassMaterial).add(GRASS_DEFAULTS, { cullMode: "none" });
        for (let k = 0; k < PATCHES * PATCHES; k++) {
            const entity = world.create();
            world.add(entity, Transform, { translation: [0, -1e4, 0] });
            // The shader puts the blades on the ground, so the sphere allows for slopes across the patch.
            world.add(entity, MeshInstance, { mesh: state.grassMeshes[0]!, cullBounds: [0, 0, 0, PATCH_SIZE * 1.4] });
            world.add(entity, MeshMaterial, state.grassMaterial);
            world.add(entity, NotShadowCaster);
            state.patches.push({ entity, i: Number.NaN, j: Number.NaN, lod: 0, y: 0, at: Number.NaN, grows: false });
        }
    },
    systems: [
        {
            name: "Vegetation/Sync",
            update(world) {
                const state = world.resource(Vegetation);
                const terrain = world.resource(Terrain);
                const map = terrain.map;
                if (!map) return;
                syncPlants(world, map);
                const ground = shownMap(world)!;
                syncPlanted(world, ground, state.obstaclesFor, eyeOf(world));
                if (state.shape !== terrain.shape) {
                    state.shape = terrain.shape;
                    ridePlants(world, ground);
                }
                uploadCleared(world);
                layGrass(world, ground);
            },
        },
        {
            name: "Vegetation/Wind",
            update(world) {
                const state = world.resource(Vegetation);
                const map = world.resource(Terrain).map;
                if (!map || !state.plantMaterial || !state.grassMaterial) return;
                const time = world.time.elapsed;
                const eye = eyeOf(world);
                const [clearedX, clearedZ] = clearedCorner(world);
                const season = seasonShown(world);
                const { snow, dull, fresh } = season;
                world.resource(PlantMaterial).update(state.plantMaterial, { time, eye, ...season });
                world.resource(GrassMaterial).update(state.grassMaterial, {
                    time,
                    eye,
                    mapSize: map.settings.size,
                    low: SEA_LEVEL + map.settings.beachHeight,
                    high: SEA_LEVEL + map.settings.rockLine,
                    density: state.settings.grass,
                    clearedX,
                    clearedZ,
                    snow,
                    dull,
                    fresh,
                });
            },
        },
    ],
};
