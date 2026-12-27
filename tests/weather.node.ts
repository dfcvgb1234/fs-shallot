import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { createField, type Field, setCrop } from "../src/fields";
import { harvestProblem, harvestStatus, startHarvest } from "../src/fields/harvest";
import { GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { CombineHarvester, type Harvester } from "../src/vehicles";
import { vehicleActivity } from "../src/vehicles/stats";
import { setWeather, Weather, type WeatherKind, withoutWeather } from "../src/weather";
import { startInSummer } from "./dates";
import { placeBarnNear } from "./structures-helpers";

// Rain stops a combine in its lanes, and rain and snow are seen to fall, in the full game. The rules of the weather are
// checked in src/weather/*.test.ts. Run by path: `bun test ./tests/weather.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 4 : 2));
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let field: Field;
let combine: Harvester;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    startInSummer(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    world.resource(Money).balance = 1_000_000;
    field = createField(world, [[-40, -30], [40, -30], [40, 30], [-40, 30]]);
    world.step(1 / 60);
    combine = buyVehicle(world, placeBarnNear(world, [0, 0], 90), CombineHarvester)! as Harvester;
    setCrop(world, field.id, "wheat");
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Let game time pass, two seconds of it a frame, until something is so. */
function until(done: () => boolean, limit = 600): void {
    const clock = app.world.resource(Clock);
    const start = clock.elapsed;
    while (!done()) {
        if (clock.elapsed - start > limit) throw new Error(`still waiting after ${limit} s: ${vehicleActivity(combine)}`);
        clock.skip = 2;
        app.world.step(1 / 60);
    }
}
const wait = (seconds: number) => {
    const end = app.world.resource(Clock).elapsed + seconds;
    until(() => app.world.resource(Clock).elapsed >= end, seconds + 10);
};

test("a combine stops in its lanes when it rains, and goes on by itself when it is dry", () => {
    const { world } = app;
    setWeather(world, "rain");
    expect(harvestProblem(world, field.id)).toBe("Too wet to harvest: it is raining");
    expect(startHarvest(world, field.id)).toBe(false);
    setWeather(world, "clear");
    expect(startHarvest(world, field.id)).toBe(true);
    until(() => combine.grain > 100);
    setWeather(world, "rain");
    until(() => combine.speed === 0);
    const [grain, at] = [combine.grain, [...combine.position]];
    wait(30);
    expect([combine.grain, [...combine.position]]).toEqual([grain, at] as never);
    expect(vehicleActivity(combine)).toBe("Waiting for dry weather");
    expect(harvestStatus(world, field.id).state).toBe("waiting");
    setWeather(world, "cloudy");
    until(() => combine.grain > grain);
    expect(harvestStatus(world, field.id).state).toBe("harvesting");
});

/** What is seen from close to the ground, some time into a kind of weather. */
async function frame(kind: WeatherKind | null, snow = 0) {
    const { world } = app;
    if (kind) setWeather(world, kind);
    else withoutWeather(world);
    const clock = world.resource(Clock);
    clock.paused = false;
    for (let i = 0; i < 8; i++) {
        clock.skip = 8;
        world.step(1 / 60);
    }
    world.resource(Weather).snow = snow;
    clock.paused = true;
    const camera = world.resource(RtsCamera);
    Object.assign(camera, { focusX: 0, shownX: 0, focusZ: 0, shownZ: 0, distance: 60, shownDistance: 60 });
    attachTexture(world, camera.camera, { width: WIDTH, height: HEIGHT });
    for (let i = 0; i < 3; i++) world.step(1 / 60);
    const image = await captureTexture(world, camera.camera);
    detachView(world, camera.camera);
    const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
    for (let p = 0; p < WIDTH * HEIGHT; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) await Bun.write(`${dir}/weather-${kind ?? "none"}.ppm`, new Blob([`P6\n${WIDTH} ${HEIGHT}\n255\n`, rgb]));
    return rgb;
}
const brightness = (rgb: Uint8Array) => rgb.reduce((sum, v) => sum + v, 0) / rgb.length;
/** Mean difference between neighbors along the rows: what streaks and flakes add to. */
const speckle = (rgb: Uint8Array) => {
    let sum = 0;
    for (let i = 3; i < rgb.length; i++) sum += Math.abs(rgb[i]! - rgb[i - 3]!);
    return sum / rgb.length;
};

test("rain is darker than a clear day, snow whitens the land, and both are seen to fall", async () => {
    const none = await frame(null);
    const clear = await frame("clear");
    const rain = await frame("rain");
    const storm = await frame("storm");
    const snow = await frame("snow", 10);
    // A clear day looks as it does without weather, but for the shadows moving on and the crops swaying.
    expect(Math.abs(brightness(clear) - brightness(none))).toBeLessThan(6);
    expect(brightness(rain)).toBeLessThan(brightness(clear) - 5);
    expect(brightness(storm)).toBeLessThan(brightness(rain));
    expect(brightness(snow)).toBeGreaterThan(brightness(rain) + 10);
    // Flakes on the same white ground: with none of them falling there is less to see.
    const cloudy = await frame("cloudy", 10);
    expect(speckle(snow)).toBeGreaterThan(speckle(cloudy));
});
