import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, type World } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { STRESS_LAND } from "../src/bench/farms";
import { startHarvest } from "../src/fields/harvest";
import { GamePlugin } from "../src/game";
import { rulesOf, Starting } from "../src/protocol/local";
import { RtsCamera, snapPose } from "../src/rts-camera";
import { hashSim } from "../src/sim/hash";
import { type Save, writeSave } from "../src/sim/save";
import { createSim } from "../src/sim/testing";
import { CombineHarvester } from "../src/vehicles";
import { restDrawing, takePicture } from "./picture";

// A farm that was saved is drawn as it was: a half-cut field with its combine, and the buildings. It is saved where nothing is
// drawn, and once more from the full game that opened it. Run by path: `bun test ./tests/save.node.ts`.
setDefaultTimeout(TIMEOUT.node * 3);
const SIZE = { width: 640, height: 360 };
const opened: { dispose(): void }[] = [];
afterAll(() => opened.forEach((app) => app.dispose()));

/** The full game, opened on a saved farm. */
async function open(save: Save): Promise<World> {
    const app = await openGpuApp({
        plugins: [{ name: "Start", initialize: (world) => void (world.resource(Starting).save = save) }, GamePlugin],
    });
    opened.push(app);
    restDrawing(app.world);
    resizeViewport(app.world, 0, SIZE.width, SIZE.height, 1);
    return app.world;
}

/** The farm from above, with no time passing in it. */
async function picture(world: World, name: string, [x, z]: readonly [number, number]) {
    Object.assign(world.resource(RtsCamera), { focusX: x, focusZ: z, distance: 170, yaw: 0.4 });
    snapPose(world);
    for (let i = 0; i < 8; i++) world.step(0);
    return takePicture(world, SIZE, name);
}

/** Part of the pixels that are clearly another color. */
function differing(a: { rgba: Uint8Array | Uint8ClampedArray }, b: { rgba: Uint8Array | Uint8ClampedArray }): number {
    let count = 0;
    for (let i = 0; i < a.rgba.length; i += 4) if (Math.abs(a.rgba[i]! - b.rgba[i]!) + Math.abs(a.rgba[i + 1]! - b.rgba[i + 1]!) + Math.abs(a.rgba[i + 2]! - b.rgba[i + 2]!) > 60) count++;
    return count / (a.rgba.length / 4);
}

test("a saved farm is drawn as it was, with its machines, crops and what was cut", async () => {
    const sim = await createSim({ land: STRESS_LAND, month: 6.5 });
    const land = sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]], { crop: "wheat" });
    const [combine] = sim.farm({ machines: [CombineHarvester], workers: 1 }).machines;
    const before = await picture(await open(writeSave(sim.world)), "save-before", [0, 20]);
    expect(startHarvest(sim.world, land.id)).toBe(true);
    sim.run(400, 0.5);
    expect(combine!.task).not.toBeNull();
    const save = writeSave(sim.world);
    const first = await open(save);
    expect(hashSim(rulesOf(first))).toEqual(sim.hash());
    const cut = await picture(first, "save-cut", [0, 20]);
    // It is another picture than that of the whole field...
    expect(differing(before, cut)).toBeGreaterThan(0.05);
    // ...and the same one when what was opened is saved and opened once more.
    const again = await picture(await open(writeSave(rulesOf(first))), "save-again", [0, 20]);
    expect(differing(cut, again)).toBeLessThan(0.01);
    sim.dispose();
});
