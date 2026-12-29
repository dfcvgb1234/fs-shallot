import type { World } from "@dylanebert/shallot";
import type { Point2 } from "../fields/geometry";
import { Roads, route } from "../roads";
import { avoidBuildings, type Dock, Structures } from "../structures";
import type { Vehicle, Waypoint } from "../vehicles";

/** What everything that hauls shares: the way along the roads, and taking turns at the places it loads and unloads. */

/** Drive to a point along the roads, first going straight on through `exit`. */
export function travel(world: World, vehicle: Vehicle, exit: readonly Waypoint[], to: Point2, arrive?: string): Waypoint[] {
    const last = exit[exit.length - 1];
    const from: Point2 = last ? [last.x, last.z] : vehicle.position;
    return [...exit, ...route(world.resource(Roads).graph, from, to, vehicle.topSpeed, { preferRoads: true, arrive })];
}

/** Set off along a path, round any building in the way. */
export function setOff(world: World, vehicle: Vehicle, path: readonly Waypoint[]): void {
    vehicle.drive(avoidBuildings(world.resource(Structures).list, vehicle.position, path));
}

/** Set off to back up to a dock. It stops to one side in front until `reachDock` finds it free. */
export function backUpTo(world: World, vehicle: Vehicle, exit: readonly Waypoint[], dock: Dock): void {
    const trip = travel(world, vehicle, exit, dock.apron(vehicle.length, vehicle.towed), `Reach the front of the ${dock.label.toLowerCase()}`);
    trip.pop();
    const last = trip[trip.length - 1];
    setOff(world, vehicle, [...trip, ...dock.dock(last ? [last.x, last.z] : vehicle.position, vehicle.length, vehicle.towed)]);
    // Before the last forward run and reverse.
    vehicle.stopAt = vehicle.path.findIndex((point) => point.reverse) - (vehicle.towed ? 2 : 1);
}

/** Something at a dock or on its way to one, and whether it has the place there, which is for one at a time. */
export interface DockUser {
    dock: Dock | null;
    docked: boolean;
}

/** Lists of everything that uses docks. */
export const DockUsers = { create: () => [] as (() => readonly DockUser[])[] };

/** Whether something else has the place at the dock that one is to use. */
export const dockTaken = (world: World, user: DockUser): boolean => world.resource(DockUsers).some((users) => users().some((other) => other !== user && other.docked && other.dock === user.dock));

/** Take the place at a dock once the vehicle is in front of it and nobody else has it. */
export function reachDock(world: World, user: DockUser, vehicle: Vehicle): void {
    if (user.docked || !(vehicle.stopAt === null || vehicle.target >= vehicle.stopAt - 1)) return;
    if (dockTaken(world, user)) return;
    user.docked = true;
    vehicle.stopAt = null;
    vehicle.holding = false;
}
