import type { Point2 } from "../src/fields/geometry";
import { Clock } from "../src/economy/clock";
import { createSim, Sim, type SimOptions } from "../src/sim/testing";

/** A sim for a check, that can also take a picture. */
export type Farm = Sim & { picture(name: string, at: Point2, distance: number, yaw?: number, pitch?: number): Promise<void> };

/**
 * The rules of the game alone, which need no graphics. With SHALLOT_CAPTURE_DIR set it is the full game instead, and
 * `picture` writes what it looks like then to that folder; without it, `picture` does nothing.
 */
export async function openFarm(options: SimOptions = {}): Promise<Farm> {
    if (!process.env.SHALLOT_CAPTURE_DIR) return Object.assign(await createSim(options), { picture: async () => {} });
    const { resizeViewport } = await import("@dylanebert/shallot");
    const { openGpuApp } = await import("@dylanebert/shallot/testing/gpu");
    const { GamePlugin } = await import("../src/game");
    const { rulesOf } = await import("../src/protocol/local");
    const { RtsCamera } = await import("../src/rts-camera");
    const { restDrawing, takePicture } = await import("./picture");
    const size = { width: 960, height: 540 };
    const app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    restDrawing(world);
    resizeViewport(world, 0, size.width, size.height, 1);
    const rules = rulesOf(world);
    return Object.assign(new Sim(rules, () => app.dispose()).start(options), {
        async picture(name: string, [x, z]: Point2, distance: number, yaw?: number, pitch?: number) {
            const camera = world.resource(RtsCamera);
            Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance });
            if (yaw !== undefined) Object.assign(camera, { yaw, shownYaw: yaw });
            if (pitch !== undefined) Object.assign(camera, { pitch, shownPitch: pitch });
            const clock = rules.resource(Clock);
            const { paused } = clock;
            clock.paused = true;
            // The page steps the rules as well, and gets its copy of what they did.
            for (let i = 0; i < 3; i++) world.step(0.05);
            clock.paused = paused;
            await takePicture(world, size, name);
        },
    });
}
