import type { World } from "@dylanebert/shallot";
import type { Transport } from "../protocol";
import { choose, type MapChoice } from "../countryside/choice";
import { Countryside } from "../countryside";
import { Clock } from "../economy/clock";
import { Intake } from "../planning/intake";
import { perform } from "./commands";
import { panelData } from "./panels";

/** The way to rules on the same thread. All that passes is copied, as it is between threads, so that nobody holds on to what belongs to the other side. */
export const inProcess = (world: World): Transport => ({
    send: async (command) => perform(world, structuredClone(command)),
    look: (panel, ...subject) => structuredClone(panelData(world, panel, ...structuredClone(subject))),
});

/** What a game starts with, besides what every game does. */
export interface Start {
    /** the map, in place of one by chance */
    choice?: MapChoice;
    /** everything is built and delivered at once, for free */
    sandbox?: boolean;
    /** whether the map gets roads, markets and neighbours */
    countryside?: boolean;
    /** most milliseconds of a frame that driving gets (see `Clock`) */
    budget?: number;
}

/** Take up what a game starts with. It has to come before the rules start, as they make the map. */
export function prepare(world: World, { choice, sandbox, countryside, budget }: Start): void {
    if (choice) choose(world, choice);
    if (sandbox !== undefined) world.resource(Intake).sandbox = sandbox;
    if (countryside !== undefined) world.resource(Countryside).enabled = countryside;
    if (budget !== undefined) world.resource(Clock).budget = budget;
}
