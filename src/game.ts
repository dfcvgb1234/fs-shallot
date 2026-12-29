import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import type { MapChoice } from "./countryside/choice";
import { look, send } from "./protocol";
import { ConnectPlugin } from "./protocol/local";
import { lookAtStart } from "./rts-camera";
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
            name: "Game/Pause",
            update(world) {
                if (world.resource(Devices).keys.pressed.has("Space")) send(world, { type: "pause" });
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
