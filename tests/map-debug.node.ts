import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, type World } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Console, execute } from "../src/console";
import { registerCommands } from "../src/console/commands";
import { Clock, DRIVE_STEP, MONTH } from "../src/economy/clock";
import { GamePlugin } from "../src/game";
import { RtsCamera, snapPose } from "../src/rts-camera";
import { addRoad } from "../src/roads";
import { addStructure } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { withoutWeather } from "../src/weather";
import { restDrawing, takePicture } from "./picture";
import { rulesOf } from "../src/protocol/local";

// The console's debugging tools in the full game: what they draw on the map, and time passing.
setDefaultTimeout(TIMEOUT.browser * 2);
const [WIDTH, HEIGHT] = [640, 360];
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [GamePlugin],
    });
    rules = rulesOf(app.world);
    restDrawing(app.world);
    registerCommands(app.world);
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    withoutWeather(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
    // The game opened on a map by chance, and looks where that one had dry ground: here it may be a lake.
    Object.assign(app.world.resource(RtsCamera), { focusX: 0, focusZ: 0 });
    snapPose(app.world);
});
afterAll(() => app?.dispose());

/** Type a line, and give what the console said to it. */
async function run(line: string): Promise<string[]> {
    await execute(app.world, "clear");
    await execute(app.world, line);
    return app.world.resource(Console).lines.slice(1).map((l) => l.text);
}

/** The view now. No time passes, or the wind in the trees, which a paused game keeps, would change the picture as well. */
async function frame(name: string) {
    app.world.step(0);
    const image = await takePicture(app.world, { width: WIDTH, height: HEIGHT }, name);
    return image.rgba.slice();
}

test("roads and bounds draw over the map, and are gone when turned off", async () => {
    const { world } = app;
    const camera = world.resource(RtsCamera);
    const [x, z] = [camera.focusX, camera.focusZ];
    addRoad(rules, "dirt-road", [[x - 60, z], [x + 60, z]], new Set());
    addRoad(rules, "dirt-road", [[x, z - 40], [x, z + 30]], new Set());
    addRoad(rules, "dirt-road", [[x - 60, z + 50], [x + 60, z + 50]], new Set());
    addStructure(rules, "silo", [x + 30, z - 25], 0);
    camera.distance = 170;
    snapPose(world);
    await run("dof off");
    await run("pause on");
    // A moment for the ground to take the roads in.
    for (let i = 0; i < 5; i++) world.step(1 / 60);
    const plain = await frame("map-plain");
    const changed = (other: ArrayLike<number>) => {
        let count = 0;
        for (let i = 0; i < plain.length; i += 4) if (Math.abs(plain[i]! - other[i]!) + Math.abs(plain[i + 2]! - other[i + 2]!) > 90) count++;
        return count;
    };
    await run("roads on");
    expect(changed(await frame("map-roads"))).toBeGreaterThan(500);
    await run("roads off");
    await run("bounds on");
    expect(changed(await frame("map-bounds"))).toBeGreaterThan(200);
    await run("bounds off");
    expect(changed(await frame("map-off"))).toBeLessThan(100);
});

test("where and stats tell what is there", async () => {
    const { focusX, focusZ } = app.world.resource(RtsCamera);
    const told = await run("where");
    expect(told[0]).toBe(`Middle of the view: ${Math.round(focusX)} ${Math.round(focusZ)}`);
    expect(told[1]).toMatch(/^Height [\d.]+ m · slope [\d.]+° · water [\d,]+ m away$/);
    expect(told[2]).toMatch(/^Soil: .+ · pH \d\.\d · moisture \d+% · fertility \d+$/);
    expect(told[3]).toMatch(/^Here: Dirt road #\d+$/);
    expect((await run("stats"))[2]).toBe("Roads: 3, 0.31 km, 7 points, 5 links, 2 separate networks");
});

test("step moves a paused game by a tick, and skip goes through months", async () => {
    const { world } = app;
    const clock = rules.resource(Clock);
    clock.paused = true;
    const start = clock.elapsed;
    world.step(1 / 60);
    expect(clock.elapsed).toBe(start);
    await run("step");
    for (let i = 0; i < 3; i++) world.step(1 / 60);
    expect(clock.elapsed - start).toBeCloseTo(DRIVE_STEP);
    await run("skip 0.1");
    for (let i = 0; i < 20; i++) world.step(1 / 60);
    expect(clock.elapsed - start).toBeCloseTo(DRIVE_STEP + MONTH / 10);
    expect(clock.ahead).toBe(0);
});
