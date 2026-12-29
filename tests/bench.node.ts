import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type App, DiagnosticsStore, type World } from "@dylanebert/shallot";
import { ProfilePlugin } from "@dylanebert/shallot/extras";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Bench, BenchPlugin, bottleneck, outermost, toggleBench } from "../src/bench";
import { startOnFarm } from "../src/bench/farms";
import { Console } from "../src/console";
import { DepthOfField } from "../src/depth-of-field";
import { GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";
import { regenerate, Terrain } from "../src/terrain";
import { Vegetation } from "../src/vegetation";
import { Vehicles } from "../src/vehicles";
import { Weather } from "../src/weather";
import { Picture } from "../src/picture";
import { rulesOf } from "../src/protocol/local";

// The bench command from start to end on a small stress farm. It draws nothing here, so its times say nothing.
setDefaultTimeout(TIMEOUT.node * 4);
let app: App;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;
beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin, BenchPlugin, ProfilePlugin] });
    rules = rulesOf(app.world);
    startOnFarm(rules, 16);
    regenerate(rules, rules.resource(Terrain).settings);
    app.world.step(1 / 60);
});
afterAll(() => app.dispose());

test("the farm stands on its own land", () => {
    expect(rules.resource(Vehicles).list).toHaveLength(16);
});

test("it measures every view, and leaves everything as it was", () => {
    const { world } = app;
    const state = world.resource(Bench);
    Object.assign(state, { settle: 1, count: 3 });
    const read = () => {
        const { focusX, focusZ, distance } = world.resource(RtsCamera);
        const { on, forced } = rules.resource(Weather);
        return { focusX, focusZ, distance, on, forced, blur: world.resource(DepthOfField).enabled, grass: world.resource(Picture).grass };
    };
    const before = read();
    const { lines } = world.resource(Console);
    toggleBench(world);
    for (let i = 0; i < 400 && state.running; i++) world.step(1 / 60);
    expect(state.running).toBeNull();
    expect(lines.at(-1)!.text).toStartWith("Done");
    for (const name of ["here 15 m", "crop 40 m", "meadow 260 m", "map", "crop 40 m, no grass", "meadow 40 m, rain"]) expect(lines.some((l) => l.text.startsWith(name))).toBe(true);
    expect(lines.find((l) => l.text.startsWith("crop 40 m"))!.text).toMatch(/ 1× +\d+\.\d\d( |$)/);
    // With a graphics device that can be timed it says which side is slow.
    if (world.resource(DiagnosticsStore).get("render/timestamp_query")?.value() === 1) {
        const [, rules, picture] = lines.at(-2)!.text.match(/^In a frame the rules take (\d+\.\d) ms, drawing (\d+\.\d) ms on the processor .* What takes longest is /)!.map(Number);
        expect(rules).toBeGreaterThan(0);
        expect(picture).toBeGreaterThan(0);
    }
    expect(read()).toEqual(before);

    toggleBench(world);
    for (let i = 0; i < 20; i++) world.step(1 / 60);
    toggleBench(world);
    expect(state.running).toBeNull();
    expect(read()).toEqual(before);
});

test("it names the side that takes longest", () => {
    expect(bottleneck({ rules: 5, picture: 3, gpu: 4 })).toContain("rules");
    expect(bottleneck({ rules: 3, picture: 5, gpu: 4 })).toContain("drawing");
    expect(bottleneck({ rules: 3, picture: 5, gpu: 9 })).toContain("graphics card");
    // Side by side they don't add up.
    expect(bottleneck({ rules: 5, picture: 5, gpu: 6 })).toContain("drawing");
    expect(bottleneck({ rules: 5, picture: 5, gpu: 6 }, true)).toContain("graphics card");
});

test("what is part of something else is not counted twice", () => {
    const paths = ["Sky/Draw", "Sky/Draw/clouds", "Sky/Draw/clouds/far", "Sky/Drawing"].map((path) => ({ path }));
    expect(outermost(paths).map(({ path }) => path)).toEqual(["Sky/Draw", "Sky/Drawing"]);
});
