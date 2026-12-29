import type { World } from "@dylanebert/shallot";
import { type Berth, type Departure, leaving, wayHome } from "./fields/field-work";
import type { Point2 } from "./fields/geometry";
import { homeParking, parkVehicle } from "./structures";
import { Implement, Puller, SemiTruck, type Tractor, type Vehicle, Vehicles } from "./vehicles";
import { freeDrivers } from "./workers";

/** Tractors and semi-trucks picking up implements where they are kept, and bringing them back. Combines and their headers: ./fields/header-trip. */

/** A tractor, or a semi-truck, and an implement for it to pull. */
export interface Rig<I extends Implement = Implement, T extends Puller = Puller> {
    tractor: T;
    implement: I;
}

export const distance = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** The one nearest a point, or null of none. */
export const nearest = <T extends { position: Point2 }>(list: readonly T[], to: Point2): T | null =>
    list.reduce<T | null>((best, item) => (!best || distance(item.position, to) < distance(best.position, to) ? item : best), null);

/** Whether a machine is in its bay with nothing to do, and not waited for by anything. */
export const isIdle = (vehicle: Vehicle): boolean => vehicle.home !== null && vehicle.task === null && !vehicle.engaged;

/**
 * The parked tractor nearest a job that can pull one of the implements asked for, with the nearest such implement
 * to it that is free, or of those the one with the most `worth`. Null when no tractor or no implement is, and
 * when there is nobody of `drivers` to drive it. Who looks many times
 * over gives the `idle` machines, in the order of the list. Semi-trailers go behind semi-trucks and all else behind
 * tractors: who asks for the former too says so with `T`.
 */
export function findRig<I extends Implement, T extends Puller = Tractor>(world: World, near: Point2, match: (vehicle: Vehicle) => vehicle is I, worth: (implement: I) => number = () => 0, drivers = freeDrivers(world), idle: readonly Vehicle[] = world.resource(Vehicles).list.filter(isIdle)): Rig<I, T> | null {
    if (drivers <= 0) return null;
    const implements_ = idle.filter(match);
    if (!implements_.length) return null;
    const tractors = idle.filter((v): v is T => v instanceof Puller && implements_.some((i) => v.canTow(i)));
    const tractor = nearest(tractors, near);
    if (!tractor) return null;
    const takes = implements_.filter((i) => tractor.canTow(i));
    const most = Math.max(...takes.map(worth));
    return { tractor, implement: nearest(takes.filter((i) => worth(i) === most), tractor.position)! };
}

/** What is missing to pull any of the trailers there are, for the player, or null. */
export function pullerProblem(list: readonly Vehicle[], trailers: readonly Implement[], name: string): string | null {
    if (list.some((v) => v instanceof Puller && trailers.some((t) => v.canTow(t)))) return null;
    const semi = trailers.every((t) => t.coupling === "plate");
    // A semi-truck there is, is too weak for them.
    const larger = semi && list.some((v) => v instanceof SemiTruck);
    return `Buy a ${larger ? "larger " : ""}${semi ? "semi-truck" : "tractor"} to pull the ${name}`;
}

/** Where a vehicle is kept; for an implement, where the tractor that takes it along stands to couple or leave it there. */
export function berthOf(world: World, vehicle: Vehicle, tractor?: Puller): Berth | null {
    const parking = homeParking(world, vehicle);
    if (!parking || !vehicle.home) return null;
    const { bay } = vehicle.home;
    return { parking, bay, forward: tractor && vehicle instanceof Implement ? tractor.reachTo(vehicle) : parking.standsAt(bay, vehicle) };
}

/** Send a parked tractor to back up to a parked implement. Both are taken until `unhitch` and `parkVehicle`. */
export function fetchImplement(world: World, { tractor, implement }: Rig, task: string): void {
    const home = berthOf(world, tractor)!;
    tractor.engaged = implement.engaged = true;
    tractor.task = `Fetching the ${implement.model.toLowerCase()}`;
    implement.task = task;
    const { from, exit } = leaving(tractor, home);
    tractor.drive([...exit, ...wayHome(world, tractor, from, berthOf(world, implement, tractor)!)]);
}

/** Send a tractor to back its implement into the bay that is kept in. */
export function returnImplement(world: World, { tractor, implement }: Rig, { from, exit }: Departure): void {
    tractor.task = "Returning to its space";
    tractor.onMove = null;
    const shelf = berthOf(world, implement, tractor);
    tractor.drive(shelf ? [...exit, ...wayHome(world, tractor, from, shelf)] : []);
}

/** Leave the implement in its bay, where it has been brought, and send the tractor to its own. */
export function unhitch(world: World, { tractor, implement }: Rig): void {
    const shelf = berthOf(world, implement, tractor);
    const home = berthOf(world, tractor);
    const towed = tractor.towedWith(implement);
    tractor.uncouple();
    tractor.onMove = null;
    parkVehicle(world, implement);
    tractor.task = "Returning to its space";
    if (!shelf || !home) return parkVehicle(world, tractor);
    // As far out as with the implement still on, to turn away clear of it.
    const { from, exit } = leaving(tractor, shelf, towed);
    tractor.drive([...exit, ...wayHome(world, tractor, from, home)]);
}

/** Put a tractor and its implement in their bays at once. */
export function shelve(world: World, { tractor, implement }: Rig): void {
    if (tractor.implement === implement) tractor.uncouple();
    parkVehicle(world, implement);
    parkVehicle(world, tractor);
}

/** Whether a vehicle on its way home can still be given something else to do: until it backs into the bay. */
export function canTurnBack(vehicle: Vehicle): boolean {
    const backing = vehicle.path.findIndex((point) => point.reverse);
    // The swing in front of the bay and the run up to the reversing, longer with something in tow, are part of parking.
    return vehicle.target < backing - (vehicle.towed ? 3 : 2);
}
