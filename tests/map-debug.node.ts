import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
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

// The console's debugging tools in the full game: what they draw on the map, and time passing.
setDefaultTimeout(TIMEOUT.browser * 2);
const [WIDTH, HEIGHT] = [640, 360];
let app: Awaited<ReturnType<typeof openGpuApp>>;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureMapDebug",
                dependencies: [GamePlugin],
                initialize(world) {
                    attachTexture(world, world.resource(RtsCamera).camera, { width: WIDTH, height: HEIGHT });
                    registerCommands(world);
                },
            },
        ],
    });
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    withoutWeather(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Type a line, and give what the console said to it. */
function run(line: string): string[] {
    execute(app.world, "clear");
    execute(app.world, line);
    return app.world.resource(Console).lines.slice(1).map((l) => l.text);
}

async function frame(name: string) {
    app.world.step(1 / 60);
    const image = await captureTexture(app.world, app.world.resource(RtsCamera).camera);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) {
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
    }
    return image.rgba.slice();
}

test("roads and bounds draw over the map, and are gone when turned off", async () => {
    const { world } = app;
    const camera = world.resource(RtsCamera);
    const [x, z] = [camera.focusX, camera.focusZ];
    addRoad(world, "dirt-road", [[x - 60, z], [x + 60, z]], new Set());
    addRoad(world, "dirt-road", [[x, z - 40], [x, z + 30]], new Set());
    addRoad(world, "dirt-road", [[x - 60, z + 50], [x + 60, z + 50]], new Set());
    addStructure(world, "silo", [x + 30, z - 25], 0);
    camera.distance = 170;
    snapPose(world);
    run("dof off");
    run("pause on");
    // A moment for the ground to take the roads in.
    for (let i = 0; i < 5; i++) world.step(1 / 60);
    const plain = await frame("map-plain");
    const changed = (other: ArrayLike<number>) => {
        let count = 0;
        for (let i = 0; i < plain.length; i += 4) if (Math.abs(plain[i]! - other[i]!) + Math.abs(plain[i + 2]! - other[i + 2]!) > 90) count++;
        return count;
    };
    run("roads on");
    expect(changed(await frame("map-roads"))).toBeGreaterThan(500);
    run("roads off");
    run("bounds on");
    expect(changed(await frame("map-bounds"))).toBeGreaterThan(200);
    run("bounds off");
    expect(changed(await frame("map-off"))).toBeLessThan(100);
});

test("where and stats tell what is there", () => {
    const { focusX, focusZ } = app.world.resource(RtsCamera);
    const told = run("where");
    expect(told[0]).toBe(`Middle of the view: ${Math.round(focusX)} ${Math.round(focusZ)}`);
    expect(told[1]).toMatch(/^Height [\d.]+ m · slope [\d.]+° · water [\d,]+ m away$/);
    expect(told[2]).toMatch(/^Soil: .+ · pH \d\.\d · moisture \d+% · fertility \d+$/);
    expect(told[3]).toMatch(/^Here: Dirt road #\d+$/);
    expect(run("stats")[2]).toBe("Roads: 3, 0.31 km, 7 points, 5 links, 2 separate networks");
});

test("step moves a paused game by a tick, and skip goes through months", () => {
    const { world } = app;
    const clock = world.resource(Clock);
    clock.paused = true;
    const start = clock.elapsed;
    world.step(1 / 60);
    expect(clock.elapsed).toBe(start);
    run("step");
    for (let i = 0; i < 3; i++) world.step(1 / 60);
    expect(clock.elapsed - start).toBeCloseTo(DRIVE_STEP);
    run("skip 0.1");
    for (let i = 0; i < 20; i++) world.step(1 / 60);
    expect(clock.elapsed - start).toBeCloseTo(DRIVE_STEP + MONTH / 10);
    expect(clock.ahead).toBe(0);
});
