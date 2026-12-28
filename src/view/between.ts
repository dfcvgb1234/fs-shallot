import type { Plugin, World } from "@dylanebert/shallot";
import { Clock, DRIVE_STEP } from "../economy/clock";
import type { Point2 } from "../fields/geometry";
import { atRest, Carrier, Driving, Implement, type TippingBed, type Vehicle, Vehicles, VehiclesPlugin } from "../vehicles";
import { angleDelta } from "../vehicles/rig";

/**
 * Machines move a tick at a time, ten times a second at normal speed, and more frames than that are drawn. In between
 * they are drawn on the way from where the last tick found them to where it left them, so a tenth of a second late.
 */

/** Every number of a machine that a moving part of it is drawn by. `between.test.ts` fails when one is missing. */
export const DRAWN_BY = [
    "arm", "armOut", "augerAngle", "augerOut", "beaterAngle", "cropHeight", "discAngle", "flywheelAngle", "headerAugerAngle", "lift", "odometer",
    "open", "pickupAngle", "ramp", "reelAngle", "steer", "swing", "tip", "turned",
] as const;

/** A machine as the last tick found it, and where it left it. */
interface Before {
    position: Point2;
    heading: number;
    shownHeading: number;
    parts: (number | undefined)[];
    tip: number;
    /** the very point the tick left it at: a machine that has another since was put there, and is not on its way */
    left: Point2 | null;
}

const Between = {
    create: () => ({
        before: new Map<Vehicle, Before>(),
        /** what is drawn in place of each machine in a frame, and which frame that is */
        shown: new Map<Vehicle, Vehicle>(),
        shownFor: "",
    }),
};

type Numbers = Partial<Record<(typeof DRAWN_BY)[number], number | null>>;
const bedOf = (vehicle: Vehicle) => (vehicle as { bed?: TippingBed }).bed;
/** Only what is kept as a number: some machines work one of these out from others. */
const partOf = (vehicle: Vehicle, name: (typeof DRAWN_BY)[number]): number | undefined => {
    if (!Object.hasOwn(vehicle, name)) return undefined;
    const value = (vehicle as Numbers)[name];
    return typeof value === "number" ? value : undefined;
};

function noteBefore(world: World): void {
    const { before } = world.resource(Between);
    before.clear();
    for (const vehicle of world.resource(Vehicles).list) {
        if (atRest(vehicle)) continue;
        const { position, heading, shownHeading } = vehicle;
        before.set(vehicle, { position: [...position], heading, shownHeading, parts: DRAWN_BY.map((name) => partOf(vehicle, name)), tip: bedOf(vehicle)?.tip ?? 0, left: null });
    }
}

function noteAfter(world: World): void {
    for (const [vehicle, was] of world.resource(Between).before) {
        // Further than it can drive: it was put there.
        const far = Math.hypot(vehicle.position[0] - was.position[0], vehicle.position[1] - was.position[1]);
        was.left = far <= 2 * vehicle.topSpeed * DRIVE_STEP + 0.5 ? vehicle.position : null;
    }
}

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
    const was = state.before.get(vehicle);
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
    return shown as V;
}

/** Where a machine is drawn now, by its id, or null when there is no such one. */
export function shownAt(world: World, id: number): Point2 | null {
    const vehicle = world.resource(Vehicles).list.find((v) => v.id === id);
    return vehicle ? shownVehicle(world, vehicle).position : null;
}

export const BetweenPlugin: Plugin = {
    name: "Between",
    dependencies: [VehiclesPlugin],
    initialize(world) {
        const { before, after } = world.resource(Driving);
        before.push(noteBefore);
        after.push(noteAfter);
    },
};
