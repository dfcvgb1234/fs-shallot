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
import { Fields, FieldsPlugin } from "../fields";
import { cellsInside, pointInPolygon, type Point2 } from "../fields/geometry";
import { RoadGraph, Roads, RoadsPlugin } from "../roads";
import { RtsCamera, RtsCameraPlugin } from "../rts-camera";
import { type Structure, Structures, StructuresPlugin } from "../structures";
import { heightAt, type Heightmap, RESOLUTION, SEA_LEVEL, Terrain, TerrainPlugin } from "../terrain";
import {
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
import { DEFAULT_VEGETATION, type Plant, type PlantKind, placePlants, type Species, type VegetationSettings } from "./placement";

export * from "./placement";

/** Grass patches per side of the square that follows the camera's focus. */
export const PATCHES = 28;
/** Share of the tufts in each grass mesh, densest first; far patches use the sparser ones. */
const GRASS_SHARES = [1, 0.4, 0.16];
/** Shapes per species, picked per plant. */
const VARIANTS = 2;
/** Meters kept clear past the edge of a field, a road and a building, so crowns and trunks stay off them. */
const MARGINS: Record<PlantKind, { field: number; road: number; building: number }> = {
    tree: { field: 3, road: 2.5, building: 4 },
    bush: { field: 1.2, road: 1.2, building: 2 },
};

interface Grown extends Plant {
    entity: number;
}

export const Vegetation = {
    create: () => ({
        /** what the sliders edit, through `setVegetation` */
        settings: { ...DEFAULT_VEGETATION } as VegetationSettings,
        /** every tree and bush standing, by key */
        plants: new Map<number, Grown>(),
        trees: 0,
        bushes: 0,
        /** bumped whenever plants are placed again */
        version: 0,
        meshes: new Map<Species, MeshHandle[]>(),
        plantMaterial: null as MaterialHandle | null,
        grassMaterial: null as MaterialHandle | null,
        grassMeshes: [] as MeshHandle[],
        /** one entity per grass patch, and the patch and mesh it shows */
        patches: [] as { entity: number; i: number; j: number; lod: number }[],
        /** what the plants, their heights and the grass were last updated for */
        placedFor: "",
        structuresFor: "",
        shape: -1,
        grassFor: "",
    }),
};

/** Change how much grows. */
export function setVegetation(world: World, settings: Partial<VegetationSettings>): void {
    const state = world.resource(Vegetation);
    for (const [key, value] of Object.entries(settings) as [keyof VegetationSettings, number][])
        state.settings[key] = Math.max(0, Math.min(1, value));
}

function distanceToOutline(x: number, z: number, points: readonly Point2[]): number {
    let best = Infinity;
    for (let i = 0; i < points.length; i++) {
        const [ax, az] = points[i]!;
        const [bx, bz] = points[(i + 1) % points.length]!;
        const [ux, uz] = [bx - ax, bz - az];
        const t = Math.max(0, Math.min(1, ((x - ax) * ux + (z - az) * uz) / (ux * ux + uz * uz || 1)));
        best = Math.min(best, Math.hypot(x - ax - ux * t, z - az - uz * t));
    }
    return best;
}

/** Whether a field, road or building keeps a plant from growing at a ground point. */
export function growthBlocker(
    fields: readonly { points: readonly Point2[] }[],
    roads: RoadGraph,
    structures: readonly Structure[],
): (x: number, z: number, kind: PlantKind) => boolean {
    return (x, z, kind) => {
        const margin = MARGINS[kind];
        return (
            structures.some((s) => s.contains(x, z, margin.building) || s.inYard(x, z, margin.building)) ||
            roads.surfaceDistance(x, z) < margin.road ||
            fields.some((f) => pointInPolygon(x, z, f.points) || distanceToOutline(x, z, f.points) < margin.field)
        );
    };
}

/** Place the trees and bushes for the world as it is, keeping the entities of plants that stay. */
function place(world: World, map: Heightmap): void {
    const state = world.resource(Vegetation);
    const blocked = growthBlocker(
        world.resource(Fields).list,
        world.resource(Roads).graph,
        world.resource(Structures).list,
    );
    const wanted = new Map(placePlants(map, state.settings, blocked).map((p) => [p.key, p]));
    const transform = world.storage(Transform);
    const instance = world.storage(MeshInstance);
    for (const [key, plant] of state.plants) {
        if (wanted.has(key)) continue;
        world.destroy(plant.entity);
        state.plants.delete(key);
    }
    state.trees = 0;
    state.bushes = 0;
    for (const plant of wanted.values()) {
        if (plant.kind === "tree") state.trees++;
        else state.bushes++;
        const mesh = state.meshes.get(plant.species)![plant.key % VARIANTS]!;
        const old = state.plants.get(plant.key);
        const entity = old?.entity ?? world.create();
        if (!old) {
            world.add(entity, Transform);
            world.add(entity, MeshInstance, { mesh });
            world.add(entity, MeshMaterial, state.plantMaterial!);
        } else if (old.species !== plant.species) instance.mesh.set(entity, mesh);
        if (!old || old.x !== plant.x || old.z !== plant.z || old.scale !== plant.scale || old.angle !== plant.angle) {
            transform.rotation.set(entity, ...eulerToQuat(0, plant.angle, 0));
            transform.scale.set(entity, plant.scale, plant.scale, plant.scale);
        }
        transform.translation.set(entity, plant.x, plant.y, plant.z);
        state.plants.set(plant.key, { ...plant, entity });
    }
    state.version++;
}

/** Mark the ground under buildings, where the grass shader grows nothing. */
function uploadCleared(world: World, map: Heightmap): void {
    const texture = world.resource(ClearedTexture).texture;
    if (!texture) return;
    const cleared = new Float32Array(RESOLUTION * RESOLUTION);
    for (const s of world.resource(Structures).list) {
        // Half a meter past the walls, for the floor's edge and leaning blades.
        const w = s.width / 2 + 0.75;
        const d = s.depth / 2 + 0.75;
        const outline = [s.toWorld(-w, -d), s.toWorld(w, -d), s.toWorld(w, d), s.toWorld(-w, d)];
        for (const k of cellsInside(outline, map)) cleared[k] = 1;
    }
    world.gpu.device.queue.writeTexture(
        { texture },
        cleared,
        { bytesPerRow: RESOLUTION * 4 },
        [RESOLUTION, RESOLUTION],
    );
}

function eyeOf(world: World): [number, number, number] {
    const { camera } = world.resource(RtsCamera);
    const { x, y, z } = world.storage(Transform).translation;
    return [x.get(camera), y.get(camera), z.get(camera)];
}

/** Lay the grass patches on a fixed world grid around the camera's focus, and pick each one's mesh. */
function layGrass(world: World, map: Heightmap): void {
    const state = world.resource(Vegetation);
    const camera = world.resource(RtsCamera);
    const eye = eyeOf(world);
    const ci = Math.round(camera.shownX / PATCH_SIZE);
    const cj = Math.round(camera.shownZ / PATCH_SIZE);
    const step = (v: number) => Math.round(v / 2);
    const key = [ci, cj, step(eye[0]), step(eye[1]), step(eye[2]), map.settings.size, world.resource(Terrain).shape, world.resource(Terrain).version, state.settings.grass > 0].join();
    if (key === state.grassFor) return;
    state.grassFor = key;
    const transform = world.storage(Transform);
    const instance = world.storage(MeshInstance);
    const reach = map.settings.size / 2 + PATCH_SIZE / 2;
    for (const [k, patch] of state.patches.entries()) {
        const i = ci - PATCHES / 2 + (k % PATCHES);
        const j = cj - PATCHES / 2 + Math.floor(k / PATCHES);
        const x = i * PATCH_SIZE;
        const z = j * PATCH_SIZE;
        const y = heightAt(map, x, z);
        const distance = Math.hypot(x - eye[0], y - eye[1], z - eye[2]) - PATCH_SIZE;
        const shown = state.settings.grass > 0 && Math.abs(x) < reach && Math.abs(z) < reach && distance < GRASS_FAR;
        // Hidden patches wait far below the map, where they are culled.
        transform.translation.set(patch.entity, x, shown ? y : -1e4, z);
        const share = grassShare(distance);
        let lod = 0;
        while (lod + 1 < GRASS_SHARES.length && GRASS_SHARES[lod + 1]! >= share) lod++;
        if (lod !== patch.lod) {
            patch.lod = lod;
            instance.mesh.set(patch.entity, state.grassMeshes[lod]!);
        }
        if (i !== patch.i || j !== patch.j) {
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
            size: [RESOLUTION, RESOLUTION],
            format: "r32float",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        world.own(cleared);
        world.resource(ClearedTexture).texture = cleared;

        for (const species of ["oak", "birch", "spruce", "bush", "flowering-bush"] as const)
            state.meshes.set(
                species,
                Array.from({ length: VARIANTS }, (_, v) => meshes.add({ name: `${species} ${v}`, ...plantMesh(species, v) })),
            );
        state.plantMaterial = world.resource(PlantMaterial).add(PLANT_DEFAULTS);

        state.grassMeshes = GRASS_SHARES.map((share) => meshes.add({ name: `grass ${share}`, ...grassPatch(share) }));
        state.grassMaterial = world.resource(GrassMaterial).add(GRASS_DEFAULTS, { cullMode: "none" });
        for (let k = 0; k < PATCHES * PATCHES; k++) {
            const entity = world.create();
            world.add(entity, Transform, { translation: [0, -1e4, 0] });
            // The shader puts the blades on the ground, so the sphere allows for slopes across the patch.
            world.add(entity, MeshInstance, { mesh: state.grassMeshes[0]!, cullBounds: [0, 0, 0, PATCH_SIZE * 1.4] });
            world.add(entity, MeshMaterial, state.grassMaterial);
            world.add(entity, NotShadowCaster);
            state.patches.push({ entity, i: Number.NaN, j: Number.NaN, lod: 0 });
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
                const structures = world
                    .resource(Structures)
                    .list.map((s) => `${s.id}@${s.position}/${s.heading}`)
                    .join(";");
                const ground = `${terrain.version}.${terrain.settled}`;
                const { trees, bushes } = state.settings;
                const fields = world.resource(Fields).list.map((f) => `${f.id}:${f.points.length}`).join(";");
                const placedFor = [ground, structures, fields, world.resource(Roads).graph.version, trees, bushes].join("|");
                if (placedFor !== state.placedFor) {
                    state.placedFor = placedFor;
                    state.shape = terrain.shape;
                    place(world, map);
                } else if (state.shape !== terrain.shape) {
                    // Mid-stroke: plants ride the ground; which of them can stay is decided when the stroke ends.
                    state.shape = terrain.shape;
                    const { translation } = world.storage(Transform);
                    for (const plant of state.plants.values()) {
                        const y = heightAt(map, plant.x, plant.z);
                        if (y === plant.y) continue;
                        plant.y = y;
                        translation.set(plant.entity, plant.x, y, plant.z);
                    }
                }
                const structuresFor = `${structures}|${map.settings.size}`;
                if (structuresFor !== state.structuresFor) {
                    state.structuresFor = structuresFor;
                    uploadCleared(world, map);
                }
                layGrass(world, map);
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
                world.resource(PlantMaterial).update(state.plantMaterial, { time, eye });
                world.resource(GrassMaterial).update(state.grassMaterial, {
                    time,
                    eye,
                    mapSize: map.settings.size,
                    low: SEA_LEVEL + map.settings.beachHeight,
                    high: SEA_LEVEL + map.settings.rockLine,
                    density: state.settings.grass,
                });
            },
        },
    ],
};
