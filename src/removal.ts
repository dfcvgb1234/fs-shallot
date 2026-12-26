import type { World } from "@dylanebert/shallot";
import { Intake } from "./planning/intake";

/** Seconds the second press has to come within. */
const WITHIN = 3;

/** Pulling something down pays nothing back, so it takes two presses: what was pressed for, and until when it counts. */
export const Removal = { create: () => ({ subject: "", until: -1 }) };

/** Whether `subject` was already asked to be removed a moment ago. */
export function removalAsked(world: World, subject: string): boolean {
    const state = world.resource(Removal);
    return state.subject === subject && world.time.realElapsed <= state.until;
}

/** Ask to remove something. Returns true the second time in a row, when it should go. */
export function confirmRemoval(world: World, subject: string): boolean {
    const state = world.resource(Removal);
    const sure = world.resource(Intake).sandbox || removalAsked(world, subject);
    state.subject = sure ? "" : subject;
    state.until = world.time.realElapsed + WITHIN;
    return sure;
}
