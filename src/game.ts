import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import type { MapChoice } from "./countryside/choice";
import { SPEEDS } from "./economy/clock";
import { look, send } from "./protocol";
import { ConnectPlugin } from "./protocol/local";
import { lookAtStart } from "./rts-camera";
import { pressed, SPEED_KEYS } from "./shortcuts";
import { ViewPlugin } from "./view";

/** Whether the camera should go to the start of a map that is still being made. */
const NewWorld = { create: () => ({ pending: false }) };

/** Have another map made in the background, and look at where it starts once it is there. */
export async function newWorld(world: World, choice: Partial<MapChoice>): Promise<void> {
    // Until it is taken up, the map there is counts as the one asked for.
    await send(world, { type: "newMap", choice });
    world.resource(NewWorld).pending = true;
}

export const GamePlugin: Plugin = {
    name: "Game",
    dependencies: [ConnectPlugin, ViewPlugin],
    systems: [
        {
            name: "Game/Time",
            update(world) {
                if (pressed(world, "pause")) send(world, { type: "pause" });
                // With one of these the browser goes to another tab.
                const { held } = world.resource(Devices).keys;
                if (["Control", "Alt", "Meta"].some((key) => held.has(`${key}Left`) || held.has(`${key}Right`))) return;
                for (const [i, speed] of SPEEDS.entries()) if (pressed(world, SPEED_KEYS[i]!)) send(world, { type: "speed", speed });
            },
        },
        {
            name: "Game/Start",
            update(world) {
                const start = world.resource(NewWorld);
                if (!start.pending || !look(world, "map")?.there) return;
                start.pending = false;
                lookAtStart(world);
            },
        },
    ],
};
