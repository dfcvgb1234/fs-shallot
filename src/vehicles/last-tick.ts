import type { World } from "@dylanebert/shallot";
import type { Point2 } from "../fields/geometry";
import { DRIVE_STEP } from "../economy/clock";
import type { TippingBed } from "./bed";
import type { Vehicle } from "./vehicle";

/** Every number of a machine that a moving part of it is drawn by. `../view/between.test.ts` fails when one is missing. */
export const DRAWN_BY = [
    "aboard", "arm", "armOut", "armUp", "augerAngle", "augerOut", "beaterAngle", "cropHeight", "discAngle", "flywheelAngle", "headerAugerAngle", "lift", "odometer",
    "open", "pickupAngle", "ramp", "reelAngle", "steer", "swing", "tip", "tipped", "turned",
] as const;

/** A machine as the last tick found it. */
export interface Before {
    position: Point2;
    heading: number;
    shownHeading: number;
    parts: (number | undefined)[];
    tip: number;
    /** the very point the tick left it at: a machine that has another since was put there, and is not on its way */
    left: Point2 | null;
}

/** Where the last tick found the machines that aren't at rest, for them to be drawn on the way from there (see ../view/between). */
export const LastTick = { create: () => ({ before: new Map<Vehicle, Before>() }) };

type Numbers = Partial<Record<(typeof DRAWN_BY)[number], number | null>>;
export const bedOf = (vehicle: Vehicle) => (vehicle as { bed?: TippingBed }).bed;
/** Only what is kept as a number: some machines work one of these out from others. */
export const partOf = (vehicle: Vehicle, name: (typeof DRAWN_BY)[number]): number | undefined => {
    if (!Object.hasOwn(vehicle, name)) return undefined;
    const value = (vehicle as Numbers)[name];
    return typeof value === "number" ? value : undefined;
};

export function noteBefore(world: World, moving: Iterable<Vehicle>): void {
    const { before } = world.resource(LastTick);
    before.clear();
    for (const vehicle of moving) {
        const { position, heading, shownHeading } = vehicle;
        before.set(vehicle, { position: [...position], heading, shownHeading, parts: DRAWN_BY.map((name) => partOf(vehicle, name)), tip: bedOf(vehicle)?.tip ?? 0, left: null });
    }
}

export function noteAfter(world: World): void {
    for (const [vehicle, was] of world.resource(LastTick).before) {
        // Further than it can drive: it was put there.
        const far = Math.hypot(vehicle.position[0] - was.position[0], vehicle.position[1] - was.position[1]);
        was.left = far <= 2 * vehicle.topSpeed * DRIVE_STEP + 0.5 ? vehicle.position : null;
    }
}
