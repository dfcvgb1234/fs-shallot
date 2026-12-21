import type { World } from "@dylanebert/shallot";
import type { Point2 } from "../src/fields/geometry";
import { moveGhost, placeStructure, rotatePlacing, startPlacing, Structures, VehicleBarn } from "../src/structures";

export { buyVehicle, deleteStructure } from "../src/structures";

/**
 * Place a vehicle barn at the first valid spot on rings around `near` (from `from` meters out), trying
 * each heading, as a player would by moving the ghost. Throws if none is found.
 */
export function placeBarnNear(world: World, near: Point2, from = 45): VehicleBarn {
    startPlacing(world, "vehicle-barn");
    const state = world.resource(Structures);
    for (let radius = from; radius < from + 120; radius += 10)
        for (let a = 0; a < 16; a++) {
            const angle = (a / 16) * Math.PI * 2;
            const at: Point2 = [near[0] + Math.sin(angle) * radius, near[1] + Math.cos(angle) * radius];
            for (let turn = 0; turn < 4; turn++) {
                // Face the barn's front toward `near`, then try the other sides.
                state.heading = 0;
                rotatePlacing(world, Math.round((angle + Math.PI) / (Math.PI / 12)) + turn * 6);
                moveGhost(world, at);
                if (!state.problem) {
                    const barn = placeStructure(world);
                    if (barn instanceof VehicleBarn) return barn;
                }
            }
        }
    throw new Error("no place for a barn");
}
