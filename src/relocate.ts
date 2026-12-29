import type { Plugin, World } from "@dylanebert/shallot";
import type { Point2 } from "./fields/geometry";
import { berthOf, distance, fetchImplement, findRig, isIdle, returnImplement, shelve, unhitch } from "./hitching";
import { leaving, wayHome } from "./fields/field-work";
import { parkPair } from "./fields/header-trip";
import { HaulPlugin } from "./haul";
import { accepts, assignBay, bayFree, type BayRef, headerOf, openBays, parkings, parkVehicle, StructuresPlugin } from "./structures";
import { SowingPlugin } from "./fields/sowing";
import { TillagePlugin } from "./fields/tillage";
import { TreatmentPlugin } from "./fields/treatment";
import { Terrain } from "./terrain";
import { Carrier, Harvester, type Header, Implement, type Puller, type Vehicle, VehicleJobs, VehiclesPlugin } from "./vehicles";
import { freeDrivers } from "./workers";

/** A machine on its way to another bay, because the one it had is not meant for it any more. */
interface Move {
    vehicle: Vehicle;
    /** what pulls it, if it is an implement */
    tractor: Puller | null;
    /** what a combine tows along to its new bay */
    header?: Header | null;
    /** "parking" is the tractor going back to its own bay */
    stage: "hitching" | "moving" | "parking";
}

export const Moves = { create: () => ({ list: [] as Move[], terrainVersion: -1 }) };

/** Whether what is kept in a bay no longer may be. */
export function misplaced({ parking, bay }: BayRef): boolean {
    const vehicle = parking.bays[bay];
    return !!vehicle && !accepts(parking.filters[bay]!, vehicle.model);
}

/** Where the header goes when its combine is kept in a bay, if there is a free place for it. */
function besideBay(world: World, { parking, bay }: BayRef, header: Header): BayRef | null {
    const partner = parking.partnerOf(bay);
    return partner !== null && parking.holds(partner, header) && bayFree(world, { parking, bay: partner }) ? { parking, bay: partner } : null;
}

/** The finished bay nearest a point that a machine can go to, with its header if it has one, or null. */
function bayFor(world: World, vehicle: Vehicle, from: Point2, header: Header | null = null): BayRef | null {
    const far = ({ parking, bay }: BayRef) => distance(parking.bayPose(bay).at, from);
    return openBays(world, vehicle)
        .filter((ref) => ref.parking.construction === null && (!header || besideBay(world, ref, header)))
        .reduce<BayRef | null>((best, ref) => (!best || far(ref) < far(best) ? ref : best), null);
}

/** Send an idle machine that is misplaced to a bay that takes it, if there is one, somebody to drive and, for an implement, a tractor. A combine takes its header along. */
function relocate(world: World, vehicle: Vehicle): void {
    if (freeDrivers(world) <= 0) return;
    const header = vehicle instanceof Harvester ? headerOf(world, vehicle) : null;
    const bay = bayFor(world, vehicle, vehicle.position, header);
    if (!bay) return;
    const { list } = world.resource(Moves);
    if (vehicle instanceof Implement) {
        const rig = findRig<Implement, Puller>(world, vehicle.position, (v): v is Implement => v === vehicle);
        if (!rig) return;
        // Fetched from where it stands, before the new bay is its own.
        fetchImplement(world, rig, "Moving to another space");
        assignBay(world, vehicle, bay);
        list.push({ vehicle, tractor: rig.tractor, stage: "hitching" });
        return;
    }
    if (header) {
        (vehicle as Harvester).couple(header.wagon);
        header.engaged = true;
        header.task = "Moving to another space";
    }
    const { from, exit } = leaving(vehicle, berthOf(world, vehicle)!);
    const place = header && besideBay(world, bay, header);
    assignBay(world, vehicle, bay);
    if (header) assignBay(world, header, place!);
    vehicle.engaged = true;
    vehicle.task = "Moving to another space";
    vehicle.drive([...exit, ...wayHome(world, vehicle, from, berthOf(world, vehicle)!)]);
    list.push({ vehicle, tractor: null, header, stage: "moving" });
}

/** Put a machine that drives itself in its new bay at once, with what it tows. */
function parkAll(world: World, { vehicle, header }: Move): void {
    if (header) parkPair(world, vehicle as Harvester, header);
    else parkVehicle(world, vehicle);
}

function advance(world: World, move: Move): void {
    const { vehicle, tractor } = move;
    const driver = tractor ?? vehicle;
    if (driver instanceof Carrier ? !driver.settled : driver.moving) return;
    if (!tractor) return parkAll(world, move);
    const rig = { tractor, implement: vehicle as Implement };
    if (move.stage === "hitching") {
        tractor.couple(rig.implement);
        move.stage = "moving";
        // Straight out of the old bay, far enough to turn with the implement on.
        const ahead = tractor.length + tractor.towed + 6;
        const [x, z] = tractor.toWorld(0, ahead);
        returnImplement(world, rig, { from: [x, z], exit: [{ x, z, maxSpeed: 3, why: "Pull out with the implement" }] });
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
        for (const move of moves.list)
            if (move.tractor) shelve(world, { tractor: move.tractor, implement: move.vehicle as Implement });
            else parkAll(world, move);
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
