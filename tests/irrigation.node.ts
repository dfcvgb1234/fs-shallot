import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock, today } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { createField, type Field, plant, sowing } from "../src/fields";
import type { Point2 } from "../src/fields/geometry";
import { irrigationStatus, startIrrigation } from "../src/fields/irrigation";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import { addStructure, buyVehicle, type Parking, placementProblem, selectStructure, type Sprinkler, type Structure, type StructureKind, Structures, type WaterTank } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { RowCropTractor, TandemWaterTanker, Vehicles, type WaterTanker } from "../src/vehicles";
import { Moisture, moistureOf, setWeather } from "../src/weather";
import { setMonth } from "./dates";
import { vehicleView } from "../src/view/vehicles";

// Watering a dry field in the full game, outside the sandbox: a tanker that fills up at a water tank, and a sprinkler.
// The rules are checked in src/fields/irrigation.test.ts. Run by path: `bun test ./tests/irrigation.node.ts`.
// SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 20 : 3));
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let field: Field;
let tanker: WaterTanker;
let tank: WaterTank;
let middle: Point2;

/** Draw the game from close by. Drawing is slow without a GPU, so it is done for the pictures alone. */
async function frame(name: string, [x, z]: Point2, distance: number, yaw: number, pitch?: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const { world } = app;
    const camera = world.resource(RtsCamera);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    if (pitch !== undefined) Object.assign(camera, { pitch, shownPitch: pitch });
    attachTexture(world, camera.camera, { width: WIDTH, height: HEIGHT });
    world.resource(Clock).paused = true;
    for (let i = 0; i < 3; i++) world.step(0.05);
    world.resource(Clock).paused = false;
    const image = await captureTexture(world, camera.camera);
    detachView(world, camera.camera);
    const rgb = new Uint8Array(image.width * image.height * 3);
    for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    await Bun.write(`${dir}/irrigation-${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
}

/** Let game time pass, two seconds of it a frame, until something is so. */
function until(done: () => boolean, limit = 2000): void {
    for (let seconds = 0; !done(); seconds += 2) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        app.world.resource(Clock).skip = 2;
        app.world.step(1 / 60);
    }
}
const wait = (seconds: number) => {
    const end = app.world.resource(Clock).elapsed + seconds;
    until(() => app.world.resource(Clock).elapsed >= end, seconds + 10);
};
const level = () => moistureOf(app.world, field)!;
const parch = () => {
    level();
    app.world.resource(Moisture).get(field.id)!.level = 0.12;
};

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    world.resource(Intake).sandbox = false;
    world.resource(Money).balance = 1_000_000;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    setMonth(world, 5.2);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    // A flat spot for two spaces and a tank in a row, and a field in front of them. Whose land it is doesn't matter here.
    const state = world.resource(Structures);
    const clear = (kind: StructureKind, x: number, z: number) => {
        const probe = addStructure(world, kind, [x, z], 0);
        world.resource(Intake).sandbox = true;
        const problem = placementProblem(world, probe);
        world.resource(Intake).sandbox = false;
        state.list = state.list.filter((s) => s !== probe);
        return !problem || /land|own/i.test(problem);
    };
    search: for (let r = 0; r < 500; r += 20)
        for (let a = 0; a < 12; a++) {
            const at: Point2 = [Math.sin(a * 0.52) * r, Math.cos(a * 0.52) * r];
            if (![-40, -20, 0, 20, 40].every((x) => [0, 25, 50, 75, 100, 130].every((z) => clear("water-tank", at[0] + x, at[1] + z)))) continue;
            middle = at;
            break search;
        }
    const [x, z] = middle;
    const put = <S extends Structure>(kind: StructureKind, dx: number, dz: number): S => addStructure(world, kind, [x + dx, z + dz], 0) as unknown as S;
    tanker = buyVehicle(world, put<Parking>("parking-large", -20, 0), TandemWaterTanker) as WaterTanker;
    buyVehicle(world, put<Parking>("parking-large", -10, 0), RowCropTractor);
    tank = put<WaterTank>("water-tank", 20, 0);
    tank.putIn("water", 40_000);
    field = createField(world, [[x - 50, z + 55], [x + 50, z + 55], [x + 50, z + 130], [x - 50, z + 130]]);
    // Wheat from last September, as tall as it gets.
    plant(world, field.id, "wheat", { ...sowing("wheat", today(world) - 8.7, 1), drilled: false });
    setWeather(world, "clear");
    world.step(1 / 60);
    parch();
});
afterAll(() => app?.dispose());

test("the tanker fills up at the water tank, opens its boom and waters the field", async () => {
    const { world } = app;
    expect(vehicleView(world, tanker).rig).not.toBeNull();
    expect(startIrrigation(world, field.id)).toBe(true);
    expect(tanker.water).toBe(0);
    until(() => tanker.water > 8000);
    await frame("filling", tanker.position, 30, 0.9);
    until(() => tanker.open > 0.5);
    await frame("unfolding", tanker.position, 26, tanker.heading + 0.8);
    const before = level();
    until(() => irrigationStatus(world, field.id).progress > 0.4 && tanker.applying);
    expect(tanker.open).toBe(1);
    expect(level()).toBeGreaterThan(before + 0.05);
    await frame("tanker", tanker.position, 28, tanker.heading + 2.5);
    until(() => !tanker.task);
    expect(level()).toBeGreaterThan(0.25);
    // 7,500 m² at a liter each, out of 16,000 L.
    expect(tanker.water).toBeGreaterThan(8000);
    expect(tanker.water).toBeLessThan(9500);
    expect(tanker.open).toBe(0);
});

test("a sprinkler beside the field waters what it reaches, turning as it does", async () => {
    const { world } = app;
    const sprinkler = addStructure(world, "sprinkler", [middle[0], middle[1] + 52], 0) as Sprinkler;
    parch();
    wait(30);
    expect(sprinkler.running).toBe(true);
    // Its share of 10 mm in a day, less what dries out: more than the field had.
    expect(level()).toBeGreaterThan(0.13);
    const turned = sprinkler.turned;
    wait(3);
    expect(sprinkler.turned).not.toBe(turned);
    // Turn on until it throws over the field.
    until(() => Math.cos(sprinkler.turned) > 0.9);
    selectStructure(world, sprinkler.id);
    await frame("sprinkler", [middle[0], middle[1] + 75], 60, 0.9);
    await frame("reach", [middle[0], middle[1] + 60], 190, 0.4, 1);
    await frame("gun", sprinkler.position, 14, 2.2);
    setWeather(world, "rain");
    wait(16);
    expect(sprinkler.running).toBe(false);
});
