import type { World } from "@dylanebert/shallot";
import { Clock, DRIVE_STEP } from "../economy/clock";
import type { Point2 } from "../fields/geometry";
import { Carrier, Driving, Header, Implement, type Vehicle, Vehicles } from "../vehicles";
import { bedOf, type Before, DRAWN_BY, LastTick, partOf } from "../vehicles/last-tick";
import { angleDelta } from "../vehicles/rig";

/**
 * Machines move a tick at a time, ten times a second at normal speed, and more frames than that are drawn. In between
 * they are drawn on the way from where the last tick found them to where it left them, so a tenth of a second late.
 */

const Between = {
    create: () => ({
        /** what is drawn in place of each machine in a frame, and which frame that is */
        shown: new Map<Vehicle, Vehicle>(),
        shownFor: "",
    }),
};

type Numbers = Partial<Record<(typeof DRAWN_BY)[number], number>>;

/** A machine on its way: one like it, but for the numbers it is drawn by. */
function onTheWay(vehicle: Vehicle, was: Before, t: number): Vehicle {
    const mix = (from: number, to: number) => from + (to - from) * t;
    const shown = Object.create(vehicle) as Vehicle;
    shown.position = [mix(was.position[0], vehicle.position[0]), mix(was.position[1], vehicle.position[1])];
    shown.heading = was.heading + angleDelta(was.heading, vehicle.heading) * t;
    shown.shownHeading = was.shownHeading + angleDelta(was.shownHeading, vehicle.shownHeading) * t;
    for (const [i, name] of DRAWN_BY.entries()) {
        const [from, to] = [was.parts[i], partOf(vehicle, name)];
        if (from !== undefined && to !== undefined) (shown as Numbers)[name] = mix(from, to);
    }
    const bed = bedOf(vehicle);
    if (bed && bed.tip !== was.tip) Object.assign(shown, { bed: Object.assign(Object.create(bed), { tip: mix(was.tip, bed.tip) }) });
    return shown;
}

/**
 * A machine as it is to be drawn now: itself while it stands, and else one that is just like it, but on the way
 * between two ticks. It is there to be looked at: changing it changes nothing.
 */
export function shownVehicle<V extends Vehicle>(world: World, vehicle: V): V {
    const state = world.resource(Between);
    const { rest } = world.resource(Clock);
    const frame = `${world.resource(Driving).run} ${rest}`;
    if (state.shownFor !== frame) {
        state.shown.clear();
        state.shownFor = frame;
    }
    const was = world.resource(LastTick).before.get(vehicle);
    // The very point: one put in its bay since the tick is there already.
    const moves = was !== undefined && was.left === vehicle.position;
    const known = state.shown.get(vehicle);
    if (known && moves) return known as V;
    if (!moves) return vehicle;
    const shown = onTheWay(vehicle, was, Math.min(1, rest / DRIVE_STEP));
    state.shown.set(vehicle, shown);
    // What tows and what is towed look at each other to know where they stand.
    if (vehicle instanceof Implement && vehicle.tractor) (shown as unknown as Implement).tractor = shownVehicle(world, vehicle.tractor);
    if (vehicle instanceof Carrier && vehicle.implement) (shown as unknown as Carrier).implement = shownVehicle(world, vehicle.implement);
    if (vehicle instanceof Header) (shown as unknown as { wagon: Vehicle }).wagon = shownVehicle(world, vehicle.wagon);
    return shown as V;
}

/** Where a machine is drawn now, by its id, or null when there is no such one. */
export function shownAt(world: World, id: number): Point2 | null {
    const vehicle = world.resource(Vehicles).list.find((v) => v.id === id);
    return vehicle ? shownVehicle(world, vehicle).position : null;
}
