import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { Clock } from "./economy/clock";
import { connect } from "./protocol";
import { lookAtStart } from "./rts-camera";
import { SimPlugin } from "./sim";
import { inProcess } from "./sim/serve";
import { randomSeed, regenerate, requestRegenerate, Terrain } from "./terrain";
import { ViewPlugin } from "./view";

/** Whether the camera should go to the start of a world that is still being built. */
const NewWorld = { create: () => ({ pending: false }) };

/** Rebuild the world with a new seed (same settings) and recentre the camera on it.
 *  `now` builds on this thread before returning (tests); otherwise it builds in the background. */
export function newWorld(world: World, seed = randomSeed(), now = false): void {
    if (now) regenerate(world, { seed });
    else requestRegenerate(world, { seed }, 0);
    world.resource(NewWorld).pending = true;
}

export const GamePlugin: Plugin = {
    name: "Game",
    dependencies: [SimPlugin, ViewPlugin],
    initialize(world) {
        connect(world, inProcess(world));
    },
    systems: [
        {
            name: "Game/Pause",
            update(world) {
                const clock = world.resource(Clock);
                if (world.resource(Devices).keys.pressed.has("Space")) clock.paused = !clock.paused;
            },
        },
        {
            name: "Game/Start",
            update(world) {
                const start = world.resource(NewWorld);
                const terrain = world.resource(Terrain);
                if (!start.pending || terrain.map?.settings.seed !== terrain.settings.seed) return;
                start.pending = false;
                lookAtStart(world);
            },
        },
    ],
};
