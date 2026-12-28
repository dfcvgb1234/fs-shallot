import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { App } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Bench, BenchPlugin, startOnFarm, toggleBench } from "../src/bench";
import { Console } from "../src/console";
import { DepthOfField } from "../src/depth-of-field";
import { GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";
import { regenerate, Terrain } from "../src/terrain";
import { Vegetation } from "../src/vegetation";
import { Vehicles } from "../src/vehicles";
import { Weather } from "../src/weather";

// The bench command from start to end on a small stress farm. It draws nothing here, so its times say nothing.
setDefaultTimeout(TIMEOUT.node * 4);
let app: App;
beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin, BenchPlugin] });
    startOnFarm(app.world, 16);
    regenerate(app.world, app.world.resource(Terrain).settings);
    app.world.step(1 / 60);
});
afterAll(() => app.dispose());

test("the farm stands on its own land", () => {
    expect(app.world.resource(Vehicles).list).toHaveLength(16);
});

test("it measures every view, and leaves everything as it was", () => {
    const { world } = app;
    const state = world.resource(Bench);
    Object.assign(state, { settle: 1, count: 3 });
    const read = () => {
        const { focusX, focusZ, distance } = world.resource(RtsCamera);
        const { on, forced } = world.resource(Weather);
        return { focusX, focusZ, distance, on, forced, blur: world.resource(DepthOfField).enabled, grass: world.resource(Vegetation).settings.grass };
    };
    const before = read();
    const { lines } = world.resource(Console);
    toggleBench(world);
    for (let i = 0; i < 400 && state.running; i++) world.step(1 / 60);
    expect(state.running).toBeNull();
    expect(lines.at(-1)!.text).toStartWith("Done");
    for (const name of ["here 15 m", "crop 40 m", "meadow 260 m", "map", "crop 40 m, no grass", "meadow 40 m, rain"]) expect(lines.some((l) => l.text.startsWith(name))).toBe(true);
    expect(lines.find((l) => l.text.startsWith("crop 40 m"))!.text).toMatch(/ 1× +\d+\.\d\d$/);
    expect(read()).toEqual(before);

    toggleBench(world);
    for (let i = 0; i < 20; i++) world.step(1 / 60);
    toggleBench(world);
    expect(state.running).toBeNull();
    expect(read()).toEqual(before);
});
