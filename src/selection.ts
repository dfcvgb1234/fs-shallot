import type { World } from "@dylanebert/shallot";

/**
 * Which machine the player has picked, and which is under the cursor: ids, or 0. That is the player's affair and not
 * the rules', so a machine sold since can still be named here; `Build/Vehicles` lets go of it. What else can be picked
 * is still kept with its rules.
 */
export const Selection = { create: () => ({ vehicle: 0, hoveredVehicle: 0 }) };

export function selectVehicle(world: World, id: number): void {
    world.resource(Selection).vehicle = id;
}
