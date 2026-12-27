import { eulerToQuat, type MeshHandle, MeshInstance, MeshMaterial, Transform, type World } from "@dylanebert/shallot";
import type { MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import { fieldAt } from "../fields";
import { landProblem } from "../countryside/land";
import { pointInPolygon } from "../fields/geometry";
import { Intake, planned } from "../planning/intake";
import { planGraph, Roads } from "../roads";
import { Structures } from "../structures";
import { heightAt, type Heightmap, shownMap, Terrain } from "../terrain";
import type { Species } from "./placement";

/** Trees and bushes planted by hand, one per click. Unlike those that grow by themselves, all are always drawn. */

export const SPECIES: Record<Species, { label: string; tree: boolean }> = {
    oak: { label: "Oak", tree: true },
    birch: { label: "Birch", tree: true },
    spruce: { label: "Spruce", tree: true },
    bush: { label: "Bush", tree: false },
    "flowering-bush": { label: "Flowering bush", tree: false },
};
export const SPECIES_LIST = Object.keys(SPECIES) as Species[];

/** Meters from the camera past which the simpler mesh is used. */
const FAR = 350;

export interface PlantedPlant {
    id: number;
    species: Species;
    x: number;
    z: number;
    /** radians around the vertical */
    angle: number;
    scale: number;
    entity: number;
    /** something was built over it: hidden until that goes */
    covered: boolean;
}

export const Planted = {
    create: () => ({
        list: [] as PlantedPlant[],
        /** those in the plan, or on order: drawn while planning */
        planned: [] as PlantedPlant[],
        nextId: 1,
        /** species of the plant under the cursor, or null when not planting */
        planting: null as Species | null,
        /** turn and size of the next plant, so what the cursor shows is what is planted */
        next: { angle: 0, scale: 1 },
        /** ground point under the cursor, or null */
        at: null as [number, number] | null,
        /** why nothing can be planted there, or "" */
        problem: "",
        /** bumped on any change the UI should show */
        version: 0,
        /** draws the plant under the cursor */
        ghost: 0,
        meshes: new Map<Species, MeshHandle[]>(),
        material: null as MaterialHandle | null,
        coveredFor: "",
        stoodFor: "",
        eye: [Infinity, 0, 0] as [number, number, number],
    }),
};

/** Share the meshes and material of the plants that grow by themselves; the last mesh of each species is the simple one. */
export function addPlantedMeshes(world: World, meshes: Map<Species, MeshHandle[]>, material: MaterialHandle): void {
    const state = world.resource(Planted);
    state.meshes = meshes;
    state.material = material;
    state.ghost = world.create();
    world.add(state.ghost, Transform, { translation: [0, -1e4, 0] });
    world.add(state.ghost, MeshInstance, { mesh: meshes.get("oak")![0]! });
    world.add(state.ghost, MeshMaterial, material);
}

function shuffle(world: World): void {
    const state = world.resource(Planted);
    const tree = !state.planting || SPECIES[state.planting].tree;
    state.next = { angle: Math.random() * Math.PI * 2, scale: tree ? 0.95 + Math.random() * 0.6 : 0.8 + Math.random() * 0.6 };
}

/** Start planting a species, or stop with null. */
export function setPlanting(world: World, species: Species | null): void {
    const state = world.resource(Planted);
    if (state.planting === species) return;
    state.planting = species;
    state.at = null;
    state.problem = "";
    if (species) shuffle(world);
    state.version++;
}

/** Why a plant can't stand at a ground point, or "". */
export function plantProblem(world: World, x: number, z: number, withPlan = true): string {
    const map = withPlan ? shownMap(world) : world.resource(Terrain).map;
    if (!map) return "No terrain";
    const half = map.settings.size / 2;
    if (Math.abs(x) > half || Math.abs(z) > half) return "Outside the map";
    if (heightAt(map, x, z) < 0.1) return "Can't plant in water";
    const land = withPlan && landProblem(world, [[x, z]]);
    if (land) return land;
    const plan = world.resource(Intake);
    const structures = [...world.resource(Structures).list, ...(withPlan ? plan.structures : [])];
    if (structures.some((s) => s.contains(x, z, 0.5))) return "A building is in the way";
    if ((withPlan ? planGraph(world) : world.resource(Roads).graph).surfaceDistance(x, z) < 0.3) return "A road is in the way";
    if (fieldAt(world, x, z) || (withPlan && plan.fields.some((f) => pointInPolygon(x, z, f.points)))) return "A field is in the way";
    return "";
}

/** Move the plant under the cursor. */
export function aimPlant(world: World, at: [number, number] | null): void {
    const state = world.resource(Planted);
    state.at = at;
    const problem = at ? plantProblem(world, ...at) : "";
    if (problem === state.problem) return;
    state.problem = problem;
    state.version++;
}

/** Plant one of the chosen species at a ground point. Returns it, or null with `problem` saying why not, or when it was planned. */
export function plantAt(world: World, x: number, z: number): PlantedPlant | null {
    const state = world.resource(Planted);
    if (!state.planting) return null;
    aimPlant(world, [x, z]);
    if (state.problem) return null;
    const plant = { species: state.planting, x, z, ...state.next };
    shuffle(world);
    state.version++;
    return planned(world, { kind: "plant", ...plant }) ? null : addPlant(world, plant);
}

type PlantSpot = Pick<PlantedPlant, "species" | "x" | "z" | "angle" | "scale">;

function rooted(world: World, spot: PlantSpot): PlantedPlant {
    const state = world.resource(Planted);
    const entity = world.create();
    world.add(entity, Transform, { translation: [0, -1e4, 0] });
    world.add(entity, MeshInstance, { mesh: state.meshes.get(spot.species)![0]! });
    world.add(entity, MeshMaterial, state.material!);
    state.stoodFor = "";
    state.version++;
    return { species: spot.species, x: spot.x, z: spot.z, angle: spot.angle, scale: spot.scale, id: state.nextId++, entity, covered: false };
}

/** Put a tree or bush in the ground. */
export function addPlant(world: World, spot: PlantSpot): PlantedPlant {
    const plant = rooted(world, spot);
    world.resource(Planted).list.push(plant);
    return plant;
}

/** Show these plants, which are only planned, in place of those shown before. */
export function showPlannedPlants(world: World, spots: readonly PlantSpot[]): void {
    const state = world.resource(Planted);
    if (spots.length === 0 && state.planned.length === 0) return;
    for (const { entity } of state.planned) world.destroy(entity);
    state.planned = spots.map((spot) => rooted(world, spot));
}

/** Remove the planted plants that match. */
export function uprootPlanted(world: World, gone: (plant: PlantedPlant) => boolean): void {
    const state = world.resource(Planted);
    const kept: PlantedPlant[] = [];
    for (const plant of state.list) {
        if (gone(plant)) world.destroy(plant.entity);
        else kept.push(plant);
    }
    if (kept.length === state.list.length) return;
    state.list = kept;
    state.version++;
}

/** Take back the last plant planted. */
export function undoPlant(world: World): void {
    const last = world.resource(Planted).list.at(-1);
    if (last) uprootPlanted(world, (p) => p === last);
}


/** Stand the plants on the ground, hide those something was built over, and show the one under the cursor. */
export function syncPlanted(world: World, map: Heightmap, builtFor: string, eye: [number, number, number]): void {
    const state = world.resource(Planted);
    const terrain = world.resource(Terrain);
    const transform = world.storage(Transform);
    const instance = world.storage(MeshInstance);
    const coveredFor = [builtFor, terrain.version, terrain.settled].join("|");
    if (coveredFor !== state.coveredFor) {
        state.coveredFor = coveredFor;
        state.stoodFor = "";
        for (const plant of state.list) plant.covered = plantProblem(world, plant.x, plant.z, false) !== "";
    }
    const moved = Math.hypot(eye[0] - state.eye[0], eye[1] - state.eye[1], eye[2] - state.eye[2]) > 20;
    const stoodFor = `${terrain.version}.${terrain.shape}`;
    if (moved || stoodFor !== state.stoodFor) {
        state.stoodFor = stoodFor;
        state.eye = eye;
        for (const { species, x, z, angle, scale, entity, covered, id } of [...state.list, ...state.planned]) {
            const y = heightAt(map, x, z);
            transform.translation.set(entity, x, covered ? -1e4 : y, z);
            transform.rotation.set(entity, ...eulerToQuat(0, angle, 0));
            transform.scale.set(entity, scale, scale, scale);
            const meshes = state.meshes.get(species)!;
            const far = Math.hypot(x - eye[0], y - eye[1], z - eye[2]) > FAR;
            instance.mesh.set(entity, meshes[far ? meshes.length - 1 : id % (meshes.length - 1)]!);
        }
    }
    const { planting, at, next, ghost } = state;
    const shown = planting && at && !state.problem;
    transform.translation.set(ghost, at?.[0] ?? 0, shown ? heightAt(map, at[0], at[1]) : -1e4, at?.[1] ?? 0);
    if (!shown) return;
    transform.rotation.set(ghost, ...eulerToQuat(0, next.angle, 0));
    transform.scale.set(ghost, next.scale, next.scale, next.scale);
    const meshes = state.meshes.get(planting)!;
    instance.mesh.set(ghost, meshes[state.nextId % (meshes.length - 1)]!);
}
