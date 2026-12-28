import type { World } from "@dylanebert/shallot";
import { fieldAt } from "../fields";
import { landProblem } from "../countryside/land";
import { pointInPolygon } from "../fields/geometry";
import { Intake, planned } from "../planning/intake";
import { planGraph, Roads } from "../roads";
import { chance } from "../sim/chance";
import { Structures } from "../structures";
import { heightAt, shownMap, Terrain } from "../terrain";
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

export interface PlantedPlant {
    id: number;
    species: Species;
    x: number;
    z: number;
    /** radians around the vertical */
    angle: number;
    scale: number;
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
        /** bumped when a plant comes, goes, or is covered or uncovered */
        placed: 0,
        coveredFor: "",
    }),
};

function shuffle(world: World): void {
    const state = world.resource(Planted);
    const tree = !state.planting || SPECIES[state.planting].tree;
    const random = chance(world, "planting");
    state.next = { angle: random() * Math.PI * 2, scale: tree ? 0.95 + random() * 0.6 : 0.8 + random() * 0.6 };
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
    state.placed++;
    state.version++;
    return { species: spot.species, x: spot.x, z: spot.z, angle: spot.angle, scale: spot.scale, id: state.nextId++, covered: false };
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
    state.placed++;
    state.planned = spots.map((spot) => rooted(world, spot));
}

/** Remove the planted plants that match. */
export function uprootPlanted(world: World, gone: (plant: PlantedPlant) => boolean): void {
    const state = world.resource(Planted);
    const kept = state.list.filter((plant) => !gone(plant));
    if (kept.length === state.list.length) return;
    state.list = kept;
    state.placed++;
    state.version++;
}

/** Take back the last plant planted. */
export function undoPlant(world: World): void {
    const last = world.resource(Planted).list.at(-1);
    if (last) uprootPlanted(world, (p) => p === last);
}

/** Hide the plants something was built over, and show those it was taken away from again. `builtFor` tells what is built. */
export function coverPlanted(world: World, builtFor: string): void {
    const state = world.resource(Planted);
    const terrain = world.resource(Terrain);
    const coveredFor = [builtFor, terrain.version, terrain.settled].join("|");
    if (coveredFor === state.coveredFor) return;
    state.coveredFor = coveredFor;
    state.placed++;
    for (const plant of state.list) plant.covered = plantProblem(world, plant.x, plant.z, false) !== "";
}
