import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, Transform, type World } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock, today } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { createField, type Field, plant, setCrop, sowing } from "../src/fields";
import { GamePlugin } from "../src/game";
import { RtsCamera, snapPose } from "../src/rts-camera";
import { addStructure, deleteStructure, type Sprinkler } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { Moisture, moistureOf, setWeather, Weather, type WeatherKind, withoutWeather } from "../src/weather";
import { WeatherLook } from "../src/weather/look";
import { startInSummer } from "../src/sim/dates";
import { drawn, restDrawing, takePicture } from "./picture";
import { rulesOf } from "../src/protocol/local";

// Sprinklers turn, and rain and snow are seen to fall, in the full game. The rules of the weather are
// checked in src/weather/*.test.ts. Run by path: `bun test ./tests/weather.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 4 : 2));
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;
let field: Field;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    rules = rulesOf(app.world);
    restDrawing(app.world);
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    startInSummer(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    rules.resource(Money).balance = 1_000_000;
    field = createField(rules, [[-40, -30], [40, -30], [40, 30], [-40, 30]]);
    world.step(1 / 60);
    setCrop(rules, field.id, "wheat");
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Let game time pass, two seconds of it a frame, until something is so. */
function until(done: () => boolean, limit = 600): void {
    const clock = rules.resource(Clock);
    const start = clock.elapsed;
    while (!done()) {
        if (clock.elapsed - start > limit) throw new Error(`still waiting after ${limit} s`);
        clock.skip = 2;
        app.world.step(1 / 60);
    }
}
const wait = (seconds: number) => {
    const end = rules.resource(Clock).elapsed + seconds;
    until(() => rules.resource(Clock).elapsed >= end, seconds + 10);
};

/** Look at the field from so far away, and draw what is seen. Hardly any time passes from one picture to the next, so that nothing sways. */
async function look(distance: number, name: string) {
    const { world } = app;
    const camera = world.resource(RtsCamera);
    Object.assign(camera, { focusX: 0, focusZ: 0, distance });
    snapPose(world);
    for (let i = 0; i < 3; i++) world.step(1e-6);
    const image = await takePicture(world, { width: WIDTH, height: HEIGHT }, `weather-${name}`);
    const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
    for (let p = 0; p < WIDTH * HEIGHT; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    return rgb;
}

/** What is seen some time into a kind of weather, with so much snow lying, and the game paused. */
async function frame(kind: WeatherKind | null, snow = 0) {
    const { world } = app;
    if (kind) setWeather(rules, kind);
    else withoutWeather(rules);
    const clock = rules.resource(Clock);
    clock.paused = false;
    for (let i = 0; i < 8; i++) {
        clock.skip = 8;
        world.step(1 / 60);
    }
    rules.resource(Weather).snow = snow;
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
test("a sprinkler turns as it waters, and stands still in the rain", () => {
    const { world } = app;
    setWeather(rules, "clear");
    const [x, z] = field.points[0]!;
    const sprinkler = addStructure(rules, "sprinkler", [x, z - 4], 0) as Sprinkler;
    // Wheat from last September: ripe, it would need no water.
    plant(rules, field.id, "wheat", { ...sowing("wheat", today(rules) - 8.7, 1), drilled: false });
    // The soil starts afresh with the weather, and with a new crop.
    world.step(1 / 60);
    moistureOf(rules, field);
    rules.resource(Moisture).get(field.id)!.level = 0.12;
    wait(30);
    expect(sprinkler.running).toBe(true);
    // It turns where it is drawn: to the rules it is all the same.
    const { turned } = drawn(world, sprinkler);
    wait(3);
    expect(drawn(world, sprinkler).turned).not.toBe(turned);
    setWeather(rules, "rain");
    wait(16);
    expect(sprinkler.running).toBe(false);
    deleteStructure(rules, sprinkler.id);
    setCrop(rules, field.id, null);
    setCrop(rules, field.id, "wheat");
});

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
    setCrop(rules, field.id, null);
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
