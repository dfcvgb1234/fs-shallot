import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { balesOn } from "../src/bales";
import { Clock, MONTH, today } from "../src/economy/clock";
import { createField, type Field, plant, setCrop, sowing } from "../src/fields";
import { baleStatus, startBaling } from "../src/fields/baling";
import { countCells } from "../src/fields/cover";
import { mowingProblem, mowingStatus, startMowing } from "../src/fields/mowing";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, type HayShelter } from "../src/structures";
import { CROP, CUT, DEFAULT_SETTINGS, Ground, PRESETS, regenerate, STRAW } from "../src/terrain";
import { DiscMower, MediumBaler, SelfLoadingBaleTrailer, TrackedTractor, Vehicles } from "../src/vehicles";
import { setMonth } from "./dates";
import { placeBarnNear, placeNear, placeSpaceNear } from "./structures-helpers";

// Grass in the full game: mown, baled, brought in as hay, and mown again once it has grown, and what it looks like on the way.
// The rules are checked in src/fields/mowing.test.ts. Run by path: `bun test ./tests/grass.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 8 : 3));
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let field: Field;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    // The machines are bought at once, and nobody has to be hired.
    world.resource(Intake).sandbox = true;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    setMonth(world, 4);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    field = createField(world, [[-40, -30], [40, -30], [40, 30], [-40, 30]]);
    setCrop(world, field.id, "grass");
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Let game time pass, a second of it a frame, until something is so. */
function until(done: () => boolean, limit = 2500): void {
    for (let seconds = 0; !done(); seconds++) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        app.world.resource(Clock).skip = 1;
        app.world.step(1 / 60);
    }
}
const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);
const cells = (bit: number) => countCells(app.world.resource(Ground).cover, field, bit).set;

/** The mean color of the middle of the field from close by. */
async function shown(name: string, distance = 60): Promise<[number, number, number]> {
    const { world } = app;
    const camera = world.resource(RtsCamera);
    Object.assign(camera, { focusX: 0, shownX: 0, focusZ: 0, shownZ: 0, distance, shownDistance: distance, yaw: 0.7, shownYaw: 0.7 });
    attachTexture(world, camera.camera, { width: WIDTH, height: HEIGHT });
    world.resource(Clock).paused = true;
    for (let i = 0; i < 3; i++) world.step(1 / 60);
    world.resource(Clock).paused = false;
    const image = await captureTexture(world, camera.camera);
    detachView(world, camera.camera);
    const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
    for (let p = 0; p < WIDTH * HEIGHT; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) await Bun.write(`${dir}/grass-${name}.ppm`, new Blob([`P6\n${WIDTH} ${HEIGHT}\n255\n`, rgb]));
    const sum: [number, number, number] = [0, 0, 0];
    let n = 0;
    for (let y = HEIGHT * 0.35; y < HEIGHT * 0.65; y++)
        for (let x = WIDTH * 0.35; x < WIDTH * 0.65; x++, n++) for (let c = 0; c < 3; c++) sum[c]! += rgb[(Math.floor(y) * WIDTH + Math.floor(x)) * 3 + c]!;
    return sum.map((v) => v / n) as [number, number, number];
}

test("grass is mown into rows of hay, baled, brought in, and grows until it is mown again", async () => {
    const { world } = app;
    const tall = await shown("ready");
    expect(tall[1]).toBeGreaterThan(tall[0] * 1.1);
    expect(mowingProblem(world, field.id)).toBe("Buy a mower in the shop");
    const barn = placeBarnNear(world, [0, 0], 90);
    for (const Model of [TrackedTractor, DiscMower]) buyVehicle(world, barn, Model);
    expect(startMowing(world, field.id)).toBe(true);
    until(() => mowingStatus(world, field.id).state === "mowing" && cells(CUT) > cells(CROP) * 0.5);
    await shown("mowing");
    until(() => field.straw !== null && cells(CUT) === 0);
    expect(cells(STRAW)).toBe(field.straw!.cells);
    const { kg } = field.straw!;
    expect(kg).toBeGreaterThan(500);
    const rows = await shown("rows");
    // Hay is paler and yellower than the grass was.
    expect(rows[0]).toBeGreaterThan(tall[0]);
    until(idle);

    const shelter = placeNear(world, "hay-shelter", [0, 0], barn) as HayShelter;
    for (const Model of [MediumBaler, SelfLoadingBaleTrailer]) buyVehicle(world, placeSpaceNear(world, [0, 0]), Model);
    expect(startBaling(world, field.id)).toBe(true);
    until(() => baleStatus(world, field.id).state === "working" && balesOn(world, field.id).length > 2);
    expect(balesOn(world, field.id).every((bale) => bale.good === "hay")).toBe(true);
    await shown("bales");
    until(() => field.straw === null && balesOn(world, field.id).length === 0 && idle());
    expect(shelter.straw).toBe(0);
    expect(shelter.hay).toBeGreaterThan(kg - 250);
    expect(shelter.hay).toBeLessThanOrEqual(kg + 1e-6);

    expect(mowingProblem(world, field.id)).toMatch(/^Ready to cut in /);
    const clock = world.resource(Clock);
    clock.elapsed += (field.growth!.ripe + 0.3 - today(world)) * MONTH;
    world.step(1 / 60);
    const again = await shown("again");
    expect(again[1]).toBeGreaterThan(again[0] * 1.1);
    expect(startMowing(world, field.id)).toBe(true);
    until(() => field.straw !== null && cells(CUT) === 0);
    expect(field.straw!.kg).toBeGreaterThan(kg * 0.7);
});

test("a short sward and a tall one look different, near and far", async () => {
    const { world } = app;
    const now = today(world);
    const seen = async (since: number, name: string, distance: number) => {
        const growth = sowing("grass", now, 0.4);
        plant(world, field.id, "grass", { ...growth, drilled: false, sward: { ...growth.sward!, since } });
        world.step(1 / 60);
        return shown(name, distance);
    };
    for (const [where, distance] of [["near", 60], ["far", 700]] as const) {
        const short = await seen(now, `short-${where}`, distance);
        const tall = await seen(-Infinity, `tall-${where}`, distance);
        for (const [red, green] of [short, tall]) expect(green).toBeGreaterThan(red);
        if (where === "near") expect(Math.hypot(...short.map((v, i) => v - tall[i]!))).toBeGreaterThan(3);
    }
});
