import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { bareMap, buildFarms, STRESS_LAND } from "../src/bench/farms";
import { Clock } from "../src/economy/clock";
import { GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";
import { SimPlugin } from "../src/sim";
import { hashSim } from "../src/sim/hash";
import { DEFAULT_SETTINGS, regenerate } from "../src/terrain";
import { addVehicle, GrainTrailer, RowCropTractor } from "../src/vehicles";
import { vehicleNode } from "../src/view/vehicles";
import { differences } from "./differences";
import { rulesOf } from "../src/protocol/local";
import { drawn } from "./picture";

// The game as it is drawn goes exactly as its rules do alone, and what is drawn moves evenly although the rules move
// ten times a second. Run by path: `bun test ./tests/repeatable.node.ts`.
setDefaultTimeout(TIMEOUT.node * 4);
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;
beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    rules = rulesOf(app.world);
});
afterAll(() => app?.dispose());

function startFarm(world: World): void {
    bareMap(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...STRESS_LAND });
    world.step(1 / 60);
    buildFarms(world, 16);
    world.resource(Clock).rest = 0;
}

test("drawing the game changes nothing in it", async () => {
    const alone = await createApp({ defaults: false, plugins: [SimPlugin] });
    try {
        const both = [{ step: app.world, of: rules }, { step: alone.world, of: alone.world }];
        for (const { of } of both) startFarm(of);
        for (let i = 0; i < 60; i++) {
            for (const { step, of } of both) {
                of.resource(Clock).skip = 10;
                step.step(1 / 60);
            }
            if (i % 5 === 0) await app.world.gpu.device.queue.onSubmittedWorkDone();
        }
        expect(hashSim(rules)).toEqual(hashSim(alone.world));
        // What is drawn is what there is, and the page keeps nothing of the rules but that.
        expect(differences(rules, app.world)).toEqual([]);
    } finally {
        alone.dispose();
    }
});

test("a tractor and its trailer go on evenly from frame to frame, wheels and all", async () => {
    const { world } = app;
    regenerate(rules, { ...DEFAULT_SETTINGS, ...STRESS_LAND });
    const tractor = addVehicle(rules, new RowCropTractor().place([0, 2000]));
    const trailer = addVehicle(rules, new GrainTrailer());
    tractor.couple(trailer);
    tractor.drive([{ x: 600, z: 2000 }]);
    Object.assign(world.resource(RtsCamera), { focusX: 60, focusZ: 2000, shownX: 60, shownZ: 2000, distance: 120, shownDistance: 120 });
    rules.resource(Clock).skip = 8;
    world.step(1 / 60);
    const at = () => [vehicleNode(world, drawn(world, tractor), "Body")!, vehicleNode(world, drawn(world, trailer), "Bed")!].map(({ translation }) => translation[0]);
    world.step(1 / 60);
    let was = at();
    const steps: number[][] = [[], []];
    for (let i = 0; i < 36; i++) {
        world.step(1 / 60);
        const now = at();
        for (const k of [0, 1]) steps[k]!.push(now[k]! - was[k]!);
        was = now;
    }
    await world.gpu.device.queue.onSubmittedWorkDone();
    expect(tractor.speed).toBeGreaterThan(5);
    for (const moved of steps) for (const step of moved) expect(Math.abs(step - tractor.speed / 60)).toBeLessThan(0.02);
});
