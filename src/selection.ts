import type { World } from "@dylanebert/shallot";

/** Something on the map that can be selected; a barrier with the id of one of its gates, or 0. */
export type Target =
    | { kind: "field" | "road" | "structure" | "area" | "vehicle" | "plot"; id: number }
    | { kind: "barrier"; id: number; gate: number };

/**
 * What the player has picked, and what is under the cursor. That is the player's affair and not the rules', so what is
 * gone since can still be named here; `Build/Selection` lets go of it. Fields and plots are still kept with their rules.
 */
export const Selection = { create: () => ({ target: null as Target | null, hovered: null as Target | null }) };

/** Pick one thing instead of what was, or nothing. `select` in ./build also lets go of a field or a plot. */
export function pick(world: World, target: Target | null): void {
    world.resource(Selection).target = target;
}

const idOf = (target: Target | null, kind: Target["kind"]) => (target?.kind === kind ? target.id : 0);

/** The id of what is picked if it is of a kind, or 0. */
export const picked = (world: World, kind: Target["kind"]): number => idOf(world.resource(Selection).target, kind);

/** The id of what is under the cursor if it is of a kind, or 0. */
export const pointedAt = (world: World, kind: Target["kind"]): number => idOf(world.resource(Selection).hovered, kind);

/** The id of the gate that is picked, or 0. */
export function pickedGate(world: World): number {
    const { target } = world.resource(Selection);
    return target?.kind === "barrier" ? target.gate : 0;
}
