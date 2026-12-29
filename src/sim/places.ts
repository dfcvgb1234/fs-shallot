import type { World } from "@dylanebert/shallot";
import type { Point2 } from "../fields/geometry";
import type { Good } from "../goods";
import { Terrain } from "../terrain";
import { hire, Workers } from "../workers";
import { Harvester, Header, type Vehicle } from "../vehicles";
import { addStructure, buyVehicle, CombineParking, type Housing, type Liquid, LiquidTank, makeStructure, type Parking, parkings, placementProblem, type Structure, type StructureKind, Structures, type SupplyStore, VehicleBarn } from "../structures";

export { buyVehicle, deleteStructure } from "../structures";

/**
 * Place a vehicle barn at the first valid spot on rings around `near` (from `from` meters out), trying
 * each heading, as a player would by moving the ghost. Throws if none is found.
 */
export function placeBarnNear(world: World, near: Point2, from = 45): VehicleBarn {
    for (let radius = from; radius < from + 120; radius += 10)
        for (let a = 0; a < 16; a++) {
            const angle = (a / 16) * Math.PI * 2;
            const at: Point2 = [near[0] + Math.sin(angle) * radius, near[1] + Math.cos(angle) * radius];
            // Face the barn's front toward `near`, then try the other sides.
            for (let turn = 0; turn < 4; turn++) {
                const spot = tryPlace(world, "vehicle-barn", at, Math.round((angle + Math.PI) / TURN) + turn * 6);
                if (spot) return addStructure(world, spot.kind, spot.position, spot.heading) as VehicleBarn;
            }
        }
    throw new Error("no place for a barn");
}

/** Radians a building is turned by at a time, as a press of R does. */
const TURN = Math.PI / 12;

/** A building of a kind at a point, turned so many times, or null where it can't stand. */
function tryPlace(world: World, kind: StructureKind, position: Point2, turns: number): Structure | null {
    const spot = Object.assign(makeStructure(kind), { position, heading: (turns * TURN) % (Math.PI * 2) });
    return placementProblem(world, spot) ? null : spot;
}

/** Place a silo, market or another building that vehicles back up to around a field, clear of a barn, with room in front of it to line up and reverse in. */
export function placeNear(world: World, kind: StructureKind, near: Point2, barn: Pick<Structure, "contains">, keepOff = 60): Structure {
    for (let radius = keepOff; radius < keepOff + 140; radius += 8)
        for (let a = 0; a < 16; a++) {
            const angle = (a / 16) * Math.PI * 2;
            const spot = tryPlace(world, kind, [near[0] + Math.sin(angle) * radius, near[1] + Math.cos(angle) * radius], a * 1.5);
            if (!spot) continue;
            const strip = Array.from({ length: 12 }, (_, i) => spot.toWorld(0, i * 4));
            if (strip.some((p) => barn.contains(...p, 6) || Math.max(Math.abs(p[0] - near[0]), Math.abs(p[1] - near[1])) < keepOff - 5)) continue;
            return addStructure(world, kind, spot.position, spot.heading);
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

/** Put a large parking space, or another kind, at the first free spot on rings around `near`, facing it: for what a barn has no room for. */
export function placeSpaceNear(world: World, near: Point2, from = 100, kind: StructureKind = "parking-large"): Parking {
    const state = world.resource(Structures);
    for (let radius = from; radius < from + 160; radius += 10)
        for (let a = 0; a < 24; a++) {
            const angle = (a / 24) * Math.PI * 2;
            const space = addStructure(world, kind, [near[0] + Math.sin(angle) * radius, near[1] + Math.cos(angle) * radius], angle + Math.PI) as Parking;
            if (!placementProblem(world, space)) return space;
            state.list = state.list.filter((s) => s !== space);
        }
    throw new Error("no place for a parking space");
}

/** Buy a machine and give it a place on rings around `near`: a parking space of its own, or for a combine that tows its header, and for headers, a combine parking. */
export function buyWithSpace(world: World, Model: new () => Vehicle, near: Point2, from = 100): Vehicle {
    const sample = new Model();
    const paired = sample instanceof Header || (sample instanceof Harvester && sample.detachable);
    const spaces = paired ? parkings(world).filter((parking) => parking instanceof CombineParking) : [];
    // One that a header or a combine waits in comes first.
    spaces.sort((a, b) => Number(b.bays.some(Boolean)) - Number(a.bays.some(Boolean)));
    for (const parking of spaces) {
        const bought = buyVehicle(world, parking, Model);
        if (bought) return bought;
    }
    return buyVehicle(world, placeSpaceNear(world, near, from, paired ? "combine-parking" : "parking-large"), Model)!;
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
