import type { World } from "@dylanebert/shallot";
import { Clock, MONTH } from "../economy/clock";
import { withoutWeather } from "../weather";

/** Set the date to a month of the year (0 = January) at once, and go without weather unless told otherwise: rain would stop the combines, and clouds change the pictures. */
export function setMonth(world: World, month: number, weather = false): void {
    if (!weather) withoutWeather(world);
    // The game starts in February.
    world.resource(Clock).elapsed = ((month + 11) % 12) * MONTH + 1;
}

/** Start in June: checks that look for green grass and golden wheat can do without the snow the game starts in. */
export const startInSummer = (world: World) => setMonth(world, 5);
