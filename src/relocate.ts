import type { Plugin, World } from "@dylanebert/shallot";
import type { Point2 } from "./fields/geometry";
import { berthOf, distance, fetchImplement, findRig, isIdle, returnImplement, shelve, unhitch } from "./hitching";
import { type Departure, leaving, wayHome } from "./fields/field-work";
import { HaulPlugin } from "./haul";
import { accepts, assignBay, type BayRef, openBays, parkings, parkVehicle, StructuresPlugin } from "./structures";
import { SowingPlugin } from "./fields/sowing";
import { TillagePlugin } from "./fields/tillage";
import { TreatmentPlugin } from "./fields/treatment";
import { Terrain } from "./terrain";
import { type Carrier, Implement, type Vehicle, VehicleJobs, VehiclesPlugin } from "./vehicles";
import { freeDrivers } from "./workers";

/** A machine on its way to another bay, because the one it had is not meant for it any more. */
interface Move {
    vehicle: Vehicle;
    /** what pulls it, if it is an implement */
    tractor: Carrier | null;
    /** the way out of the old bay with it, where that is not straight ahead */
    departure?: Departure;
    /** "parking" is the tractor going back to its own bay */
    stage: "hitching" | "moving" | "parking";
}

export const Moves = { create: () => ({ list: [] as Move[], terrainVersion: -1 }) };

/** Whether what is kept in a bay no longer may be. */
export function misplaced({ parking, bay }: BayRef): boolean {
    const vehicle = parking.bays[bay];
    return !!vehicle && !accepts(parking.filters[bay]!, vehicle.model);
}

/** The finished bay nearest a point that a machine can go to, or null. */
function bayFor(world: World, vehicle: Vehicle, from: Point2): BayRef | null {
    const far = ({ parking, bay }: BayRef) => distance(parking.bayPose(bay).at, from);
    return openBays(world, vehicle)
        .filter(({ parking }) => parking.construction === null)
        .reduce<BayRef | null>((best, ref) => (!best || far(ref) < far(best) ? ref : best), null);
}

/** Send an idle machine that is misplaced to a bay that takes it, if there is one, somebody to drive and, for an implement, a tractor. */
function relocate(world: World, vehicle: Vehicle): void {
    if (freeDrivers(world) <= 0) return;
    const bay = bayFor(world, vehicle, vehicle.position);
    if (!bay) return;
    const { list } = world.resource(Moves);
    if (vehicle instanceof Implement) {
        const rig = findRig<Implement, Carrier>(world, vehicle.position, (v): v is Implement => v === vehicle);
        if (!rig) return;
        // Fetched from where it stands, before the new bay is its own.
        fetchImplement(world, rig, "Moving to another space");
        const departure = vehicle.noseIn ? leaving(rig.tractor, berthOf(world, vehicle, rig.tractor)!) : undefined;
        assignBay(world, vehicle, bay);
        list.push({ vehicle, tractor: rig.tractor, stage: "hitching", departure });
        return;
    }
    const { from, exit } = leaving(vehicle, berthOf(world, vehicle)!);
    assignBay(world, vehicle, bay);
    vehicle.engaged = true;
    vehicle.task = "Moving to another space";
    vehicle.drive([...exit, ...wayHome(world, vehicle, from, bay)]);
    list.push({ vehicle, tractor: null, stage: "moving" });
}

function advance(world: World, move: Move): void {
    const { vehicle, tractor } = move;
    if (tractor ? !tractor.settled : vehicle.moving) return;
    if (!tractor) return parkVehicle(world, vehicle);
    const rig = { tractor, implement: vehicle as Implement };
    if (move.stage === "hitching") {
        tractor.couple(rig.implement);
        move.stage = "moving";
        // Straight out of the old bay, far enough to turn with the implement on.
        const ahead = tractor.length + tractor.towed + 6;
        const [x, z] = tractor.toWorld(0, ahead);
        returnImplement(world, rig, move.departure ?? { from: [x, z], exit: [{ x, z, maxSpeed: 3, why: "Pull out with the implement" }] });
        tractor.task = `Moving the ${vehicle.model.toLowerCase()}`;
    } else if (move.stage === "moving") {
        move.stage = "parking";
        unhitch(world, rig);
    } else parkVehicle(world, tractor);
}

/** Move machines whose bay's filter was changed to where they may be: called after each stretch of driving. */
export function relocateStep(world: World): void {
    const moves = world.resource(Moves);
    const terrain = world.resource(Terrain);
    if (moves.terrainVersion !== terrain.version) {
        moves.terrainVersion = terrain.version;
        for (const { vehicle, tractor } of moves.list)
            if (tractor) shelve(world, { tractor, implement: vehicle as Implement });
            else parkVehicle(world, vehicle);
        moves.list = [];
    }
    for (const parking of parkings(world))
        for (let bay = 0; bay < parking.bays.length; bay++) {
            const vehicle = parking.bays[bay];
            if (vehicle && misplaced({ parking, bay }) && isIdle(vehicle)) relocate(world, vehicle);
        }
    for (const move of moves.list) advance(world, move);
    moves.list = moves.list.filter(({ vehicle, tractor }) => (tractor ?? vehicle).task !== null);
}

export const RelocatePlugin: Plugin = {
    name: "Relocate",
    // After those with work for the machines, so that work comes first.
    dependencies: [SowingPlugin, TillagePlugin, TreatmentPlugin, HaulPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(relocateStep);
    },
};
