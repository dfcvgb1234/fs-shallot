import type { World } from "@dylanebert/shallot";
import { CROP_TYPES, type Grain } from "../fields/crop-types";
import { type Compartment, type FlatStorage, Structures } from "../structures";
import { isLoading } from "./loading";
import { DockUsers } from "./trips";

/** What the player may do with the compartments of a flat grain storage, and when. */

/** Whether a vehicle is tipping or being loaded at a flat grain storage, or a loader is at work in it. */
const inUse = (world: World, storage: FlatStorage): boolean =>
    isLoading(world, storage) || world.resource(DockUsers).some((users) => users().some(({ dock, docked }) => docked && dock !== null && storage.sections.includes(dock)));

/** Why a flat grain storage can't be divided in so many compartments now, or null. */
export function divideProblem(world: World, storage: FlatStorage, count: number): string | null {
    if (storage.construction !== null) return "It is still being built";
    return storage.fitProblem(count) ?? (inUse(world, storage) ? "A vehicle is at work in it" : null);
}

/** Divide a flat grain storage in so many compartments of the same size. What lies in it is moved along. */
export function divideStorage(world: World, storage: FlatStorage, count: number): boolean {
    if (divideProblem(world, storage, count) || !storage.divide(count)) return false;
    world.resource(Structures).version++;
    return true;
}

/** Why a compartment can't be kept for a grain, or for any with null, or null. */
export const reserveProblem = ({ holds }: Compartment, grain: Grain | null): string | null =>
    grain !== null && holds !== null && holds !== grain ? `There is ${CROP_TYPES[holds].grain} in it` : null;

/** Keep a compartment for one grain, or with null for the first that arrives. */
export function reserveCompartment(world: World, compartment: Compartment, grain: Grain | null): boolean {
    if (reserveProblem(compartment, grain)) return false;
    compartment.reserved = grain;
    world.resource(Structures).version++;
    return true;
}
