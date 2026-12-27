import type { World } from "@dylanebert/shallot";
import type { Point2 } from "../src/fields/geometry";
import type { Good } from "../src/goods";
import { Terrain } from "../src/terrain";
import { hire, Workers } from "../src/workers";
import { addStructure, type Housing, type Liquid, LiquidTank, moveGhost, type Parking, placementProblem, placeStructure, rotatePlacing, startPlacing, type Structure, Structures, type SupplyStore, VehicleBarn } from "../src/structures";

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

/** Place a silo, market or another building that vehicles back up to around a field, clear of a barn, with room in front of it to line up and reverse in. */
export function placeNear(world: World, kind: "silo" | "market" | "hay-shelter" | SupplyStore["kind"], near: Point2, barn: Pick<Structure, "contains">, keepOff = 60): Structure {
    startPlacing(world, kind);
    const state = world.resource(Structures);
    for (let radius = keepOff; radius < keepOff + 140; radius += 8)
        for (let a = 0; a < 16; a++) {
            const angle = (a / 16) * Math.PI * 2;
            state.heading = 0;
            rotatePlacing(world, a * 1.5);
            moveGhost(world, [near[0] + Math.sin(angle) * radius, near[1] + Math.cos(angle) * radius]);
            if (state.problem) continue;
            const ghost = state.ghost!;
            const strip = Array.from({ length: 12 }, (_, i) => ghost.toWorld(0, i * 4));
            if (strip.some((p) => barn.contains(...p, 6) || Math.max(Math.abs(p[0] - near[0]), Math.abs(p[1] - near[1])) < keepOff - 5)) continue;
            const placed = placeStructure(world);
            if (placed) return placed;
        }
    throw new Error(`no place for a ${kind}`);
}

/** Place a store of supplies around a field with something in it, for checks that sow, fertilize or spray outside the sandbox. A liquid tank is set to what goes in it. */
export function placeSupplies<S extends SupplyStore = SupplyStore>(world: World, kind: S["kind"], stock: Partial<Record<Good, number>>, near: Point2, barn: Pick<Structure, "contains">, keepOff = 60): S {
    const store = placeNear(world, kind as SupplyStore["kind"], near, barn, keepOff) as S;
    for (const [good, amount] of Object.entries(stock) as [Good, number][]) {
        if (store instanceof LiquidTank) store.liquid = good as Liquid;
        if (Math.abs(store.putIn(good, amount) - amount) > 1e-6) throw new Error(`no room for ${amount} L of ${good} in the ${store.label}`);
    }
    return store;
}

/** Put a large parking space at the first free spot on rings around `near`, facing it: for what a barn has no room for. */
export function placeSpaceNear(world: World, near: Point2, from = 100): Parking {
    const state = world.resource(Structures);
    for (let radius = from; radius < from + 160; radius += 10)
        for (let a = 0; a < 24; a++) {
            const angle = (a / 24) * Math.PI * 2;
            const space = addStructure(world, "parking-large", [near[0] + Math.sin(angle) * radius, near[1] + Math.cos(angle) * radius], angle + Math.PI) as Parking;
            if (!placementProblem(world, space)) return space;
            space.despawn(world);
            state.list = state.list.filter((s) => s !== space);
        }
    throw new Error("no place for a parking space");
}

/** Have workers live in farmhouses in a corner of the map, for checks that run several machines at once. They are paid already. */
export function staff(world: World, count: number): Housing[] {
    const corner = world.resource(Terrain).map!.settings.size / 2 - 20;
    const built: Housing[] = [];
    for (let left = count; left > 0; left -= 4) {
        const house = addStructure(world, "farmhouse", [corner - built.length * 20, corner], 0) as Housing;
        for (let i = 0; i < Math.min(left, house.beds); i++) hire(world, house, "permanent")!.reckoned = Infinity;
        built.push(house);
    }
    world.resource(Workers).version++;
    return built;
}
