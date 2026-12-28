import type { World } from "@dylanebert/shallot";
import { build } from "../drawing";
import { plantProblem } from "../protocol/fits";
import type { Species } from "./placement";
import { SPECIES } from "./planted";

/** The tree or bush in hand. */
export const Planting = {
    create: () => ({
        /** its species, or null when not planting */
        planting: null as Species | null,
        /** its turn and size, so what the cursor shows is what is planted */
        next: { angle: 0, scale: 1 },
        /** ground point under the cursor, or null */
        at: null as [number, number] | null,
        /** why nothing can be planted there, or "" */
        problem: "",
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

function shuffle(world: World): void {
    const state = world.resource(Planting);
    const tree = !state.planting || SPECIES[state.planting].tree;
    state.next = { angle: Math.random() * Math.PI * 2, scale: tree ? 0.95 + Math.random() * 0.6 : 0.8 + Math.random() * 0.6 };
}

/** Start planting a species, or stop with null. */
export function setPlanting(world: World, species: Species | null): void {
    const state = world.resource(Planting);
    if (state.planting === species) return;
    Object.assign(state, { planting: species, at: null, problem: "" });
    if (species) shuffle(world);
    state.version++;
}

/** Move the plant under the cursor. */
export function aimPlant(world: World, at: [number, number] | null): void {
    const state = world.resource(Planting);
    state.at = at;
    const problem = at ? plantProblem(world, ...at) : "";
    if (problem === state.problem) return;
    state.problem = problem;
    state.version++;
}

/** Plant one of the chosen species at a ground point, or plan to. Resolves to why it can't be, or "". */
export async function plantAt(world: World, x: number, z: number): Promise<string> {
    const state = world.resource(Planting);
    const { planting, next } = state;
    if (!planting) return "";
    aimPlant(world, [x, z]);
    if (state.problem) return state.problem;
    shuffle(world);
    state.version++;
    return build(world, { kind: "plant", species: planting, x, z, ...next });
}
