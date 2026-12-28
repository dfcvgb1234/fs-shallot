import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, Transform } from "@dylanebert/shallot";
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
import { WeatherLook } from "../src/weather/look";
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

/** Look at the field from so far away, and draw what is seen. Hardly any time passes from one picture to the next, so that nothing sways. */
async function look(distance: number, name: string) {
    const { world } = app;
    const camera = world.resource(RtsCamera);
    Object.assign(camera, { focusX: 0, shownX: 0, focusZ: 0, shownZ: 0, distance, shownDistance: distance });
    attachTexture(world, camera.camera, { width: WIDTH, height: HEIGHT });
    for (let i = 0; i < 3; i++) world.step(1e-6);
    const image = await captureTexture(world, camera.camera);
    detachView(world, camera.camera);
    const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
    for (let p = 0; p < WIDTH * HEIGHT; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) await Bun.write(`${dir}/weather-${name}.ppm`, new Blob([`P6\n${WIDTH} ${HEIGHT}\n255\n`, rgb]));
    return rgb;
}

/** What is seen some time into a kind of weather, with so much snow lying, and the game paused. */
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
    return look(60, kind ?? "none");
}

/**
 * What falling rain or snow does to a picture: the share of it that it makes lighter and darker, against the same moment
 * with nothing falling. Only the middle of the bare field counts, as grass and crops never look quite the same twice.
 */
async function fallen(kind: WeatherKind, distance: number) {
    const { world } = app;
    const falling = await look(distance, `${kind}-${distance}`);
    const state = world.resource(WeatherLook);
    const { entity } = state;
    // Out of sight, and nothing brings it back.
    state.entity = 0;
    world.storage(Transform).translation.set(entity, 0, -10_000, 0);
    const still = await look(distance, `${kind}-${distance}-without`);
    state.entity = entity;
    let [lighter, darker, all] = [0, 0, 0];
    for (let y = Math.round(HEIGHT * 0.55); y < HEIGHT * 0.95; y++)
        for (let x = Math.round(WIDTH * 0.35); x < WIDTH * 0.7; x++) {
            const i = (y * WIDTH + x) * 3;
            const change = [0, 1, 2].reduce((sum, k) => sum + falling[i + k]! - still[i + k]!, 0);
            all++;
            if (change > 9) lighter++;
            else if (change < -9) darker++;
        }
    return { lighter: lighter / all, darker: darker / all };
}
const brightness = (rgb: Uint8Array) => rgb.reduce((sum, v) => sum + v, 0) / rgb.length;
test("rain is darker than a clear day, and snow whitens the land", async () => {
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
});

test("rain and snow are pale against the land behind them, from close by and from higher up", async () => {
    setCrop(app.world, field.id, null);
    for (const kind of ["rain", "storm", "snow"] as const) {
        await frame(kind);
        for (const distance of [25, 60]) {
            const { lighter, darker } = await fallen(kind, distance);
            console.log(`${kind} from ${distance} m: ${(lighter * 100).toFixed(1)}% lighter, ${(darker * 100).toFixed(1)}% darker`);
            expect(lighter).toBeGreaterThan(0.01);
            expect(darker).toBeLessThan(lighter / 20);
        }
    }
});
