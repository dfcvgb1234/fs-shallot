import { eulerToQuat, type MeshHandle, MeshInstance, MeshMaterial, Transform, type World } from "@dylanebert/shallot";
import type { MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import { heightAt, type Heightmap, Terrain } from "../terrain";
import type { Species } from "./placement";
import { Planted, type PlantedPlant } from "./planted";
import { Planting } from "./planting";

/** Meters from the camera past which the simpler mesh is used. */
const FAR = 350;

/** What draws the plants planted by hand. */
export const PlantedView = {
    create: () => ({
        entities: new Map<PlantedPlant, number>(),
        /** draws the plant under the cursor */
        ghost: 0,
        meshes: new Map<Species, MeshHandle[]>(),
        material: null as MaterialHandle | null,
        /** the `placed` of the plants there are entities for */
        placed: 0,
        stoodFor: "",
        eye: [Infinity, 0, 0] as [number, number, number],
    }),
};

/** Share the meshes and material of the plants that grow by themselves; the last mesh of each species is the simple one. */
export function addPlantedMeshes(world: World, meshes: Map<Species, MeshHandle[]>, material: MaterialHandle): void {
    const view = world.resource(PlantedView);
    view.meshes = meshes;
    view.material = material;
    view.ghost = grow(world, "oak");
}

/** A plant's entity, out of sight. */
function grow(world: World, species: Species): number {
    const view = world.resource(PlantedView);
    const entity = world.create();
    world.add(entity, Transform, { translation: [0, -1e4, 0] });
    world.add(entity, MeshInstance, { mesh: view.meshes.get(species)![0]! });
    world.add(entity, MeshMaterial, view.material!);
    return entity;
}

/** Stand the plants on the ground, hide those something was built over, and show the one under the cursor. */
export function drawPlanted(world: World, map: Heightmap, eye: [number, number, number]): void {
    const state = world.resource(Planted);
    const view = world.resource(PlantedView);
    const terrain = world.resource(Terrain);
    const transform = world.storage(Transform);
    const instance = world.storage(MeshInstance);
    if (view.placed !== state.placed) {
        view.placed = state.placed;
        view.stoodFor = "";
        const now = new Set([...state.list, ...state.planned]);
        for (const [plant, entity] of view.entities) {
            if (now.has(plant)) continue;
            world.destroy(entity);
            view.entities.delete(plant);
        }
        for (const plant of now) if (!view.entities.has(plant)) view.entities.set(plant, grow(world, plant.species));
    }
    const moved = Math.hypot(eye[0] - view.eye[0], eye[1] - view.eye[1], eye[2] - view.eye[2]) > 20;
    const stoodFor = `${terrain.version}.${terrain.shape}`;
    if (moved || stoodFor !== view.stoodFor) {
        view.stoodFor = stoodFor;
        view.eye = eye;
        for (const [{ species, x, z, angle, scale, covered, id }, entity] of view.entities) {
            const y = heightAt(map, x, z);
            transform.translation.set(entity, x, covered ? -1e4 : y, z);
            transform.rotation.set(entity, ...eulerToQuat(0, angle, 0));
            transform.scale.set(entity, scale, scale, scale);
            const meshes = view.meshes.get(species)!;
            const far = Math.hypot(x - eye[0], y - eye[1], z - eye[2]) > FAR;
            instance.mesh.set(entity, meshes[far ? meshes.length - 1 : id % (meshes.length - 1)]!);
        }
    }
    const { ghost } = view;
    const { planting, at, next, problem } = world.resource(Planting);
    const shown = planting && at && !problem;
    transform.translation.set(ghost, at?.[0] ?? 0, shown ? heightAt(map, at[0], at[1]) : -1e4, at?.[1] ?? 0);
    if (!shown) return;
    transform.rotation.set(ghost, ...eulerToQuat(0, next.angle, 0));
    transform.scale.set(ghost, next.scale, next.scale, next.scale);
    const meshes = view.meshes.get(planting)!;
    instance.mesh.set(ghost, meshes[state.nextId % (meshes.length - 1)]!);
}
