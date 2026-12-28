import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { animalBarns, buyAnimals, type CattleBarn, fillBarn, MANURE_REACH, type ManureStore, needs } from "../src/animals";
import { BARNS } from "../src/animals/buildings";
import { SPOTS } from "../src/animals/spots";
import { AnimalView } from "../src/animals/view";
import { Clock, MONTH } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { createField, type Field } from "../src/fields";
import { startTreatment, treatStatus } from "../src/fields/treatment";
import { GamePlugin } from "../src/game";
import { SPREAD_RATE } from "../src/goods";
import { distance } from "../src/hitching";
import type { Production } from "../src/production";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, deleteStructure, type HayShelter, type Structure, type VehicleBarn } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { FeedMixer, LivestockHauler, MilkTanker, StrawBlower, TrackedTractor, TrailedManureSpreader, type Vehicle, Vehicles } from "../src/vehicles";
import { startInSummer } from "./dates";
import { placeBarnNear, placeNear, placeSpaceNear, staff } from "./structures-helpers";
import { structureView } from "../src/view/structures";

// Cattle fed and bedded from the farm's stores, their milk taken to a dairy and their manure spread on a field, in the full game.
// The rules are checked in src/animals. Run by path: `bun test ./tests/animals.node.ts`.
// SHALLOT_CAPTURE_DIR also writes PPM frames, of each barn with its animals and each machine as well.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 8 : 4));
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let barn: VehicleBarn;
let field: Field;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    // Without weather as well.
    startInSummer(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    world.resource(Money).balance = 2_000_000;
    field = createField(world, [[-25, -20], [25, -20], [25, 20], [-25, 20]]);
    barn = placeBarnNear(world, [0, 0], 60);
    staff(world, 4);
});
afterAll(() => app?.dispose());

/** Have the camera look at a place. */
function look([x, z]: readonly [number, number], away: number, yaw: number): void {
    Object.assign(app.world.resource(RtsCamera), { focusX: x, shownX: x, focusZ: z, shownZ: z, distance: away, shownDistance: away, yaw, shownYaw: yaw });
}

/** Draw a place, for the pictures alone: drawing is slow without a GPU. */
async function frame(name: string, at: readonly [number, number], away: number, yaw: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const { world } = app;
    look(at, away, yaw);
    const { camera } = world.resource(RtsCamera);
    attachTexture(world, camera, { width: WIDTH * 2, height: HEIGHT * 2 });
    const clock = world.resource(Clock);
    clock.paused = true;
    for (let i = 0; i < 3; i++) world.step(0.05);
    clock.paused = false;
    const { rgba, width, height } = await captureTexture(world, camera);
    detachView(world, camera);
    const rgb = new Uint8Array(width * height * 3);
    for (let p = 0; p < width * height; p++) rgb.set(rgba.subarray(p * 4, p * 4 + 3), p * 3);
    await Bun.write(`${dir}/animals-${name}.ppm`, new Blob([`P6\n${width} ${height}\n255\n`, rgb]));
}
const front = (name: string, { position, heading }: Structure, away: number) => frame(name, position, away, heading + 0.5);
const close = (name: string, { position, heading }: Vehicle, away = 20, turn = 2.4) => frame(name, position, away, heading + turn);

/** Let game time pass, two seconds of it a frame, until something is so. */
function until(done: () => boolean, limit = 3 * MONTH): void {
    const { world } = app;
    const clock = world.resource(Clock);
    const start = clock.elapsed;
    while (!done()) {
        if (clock.elapsed - start > limit) throw new Error(`still waiting after ${limit} s: ${world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        clock.skip = 2;
        world.step(1 / 60);
    }
}

test("cattle are fed and bedded, their milk goes to a dairy, and their manure on a field", async () => {
    const { world } = app;
    const cattle = placeNear(world, "livestock-barn", [0, 0], barn) as CattleBarn;
    const heap = placeNear(world, "manure-store", cattle.position, barn, 30) as ManureStore;
    expect(distance(heap.position, cattle.position)).toBeLessThanOrEqual(MANURE_REACH);
    const shelter = placeNear(world, "hay-shelter", [0, 0], barn) as HayShelter;
    const dairy = placeNear(world, "dairy", [0, 0], barn) as Production;
    const money = world.resource(Money);
    const had = money.balance;
    expect(buyAnimals(world, cattle, 20)).toBe(true);
    expect(money.balance).toBeLessThan(had);
    expect(needs(world, cattle).map(({ met }) => met)).toEqual([false, false, true]);
    // Eight bales of each.
    for (let i = 0; i < 8; i++) for (const good of ["hay", "straw"] as const) expect(shelter.put("medium", good)).toBe(true);
    const { hay, straw } = shelter;
    for (const Model of [TrackedTractor, FeedMixer, StrawBlower]) expect(buyVehicle(world, Model === TrackedTractor ? barn : placeSpaceNear(world, [0, 0]), Model)).not.toBeNull();
    const machine = <V extends Vehicle>(Model: new () => V) => world.resource(Vehicles).list.find((v): v is V => v instanceof Model)!;

    until(() => cattle.stockOf("hay") > 100);
    await close("feeding", machine(FeedMixer), 20, 0.6);
    until(() => cattle.stockOf("straw") > 50);
    expect([shelter.hay < hay, shelter.straw < straw]).toEqual([true, true]);
    until(() => needs(world, cattle).every(({ met }) => met));
    await front("cattle", cattle, 42);

    for (const Model of [MilkTanker, TrailedManureSpreader]) expect(buyVehicle(world, placeSpaceNear(world, [0, 0]), Model)).not.toBeNull();
    until(() => dairy.stockOf("milk") > 0 || dairy.stockOf("cheese") > 0);
    await close("milk", machine(MilkTanker), 20, 0.6);

    const spreader = machine(TrailedManureSpreader);
    until(() => heap.stockOf("manure") > 2000);
    await front("manure-store", heap, 28);
    expect(startTreatment(world, field.id, "manure")).toBe(true);
    until(() => treatStatus(world, field.id).state === "working");
    await close("spreading", spreader, 28);
    until(() => treatStatus(world, field.id).state === "none");
    expect(field.fertilized).toBe("manure");
    console.info(`${cattle.herd} cattle, care ${cattle.care.toFixed(2)}, ${Math.round(heap.stockOf("manure"))} L of manure left; the field took ${Math.round(2000 * SPREAD_RATE.manure)} L`);
    until(() => world.resource(Vehicles).list.every((v) => !v.task || v !== spreader));
    await frame("spread", [0, 0], 70, 0.7);
});

test("each barn stands on the map with its animals in it, and each machine is seen", async () => {
    const { world } = app;
    for (const Barn of BARNS) {
        const { kind, type, animal } = new Barn();
        const placed = placeNear(world, kind, [0, 0], barn) as InstanceType<typeof Barn>;
        expect(structureView(world, placed).entities.length).toBeGreaterThan(0);
        fillBarn(placed);
        placed.herd = type.places;
        look(placed.position, 45, placed.heading + 0.5);
        world.step(1 / 60);
        // Those of the barn of the first check are near as well, or not.
        const shown = animalBarns(world).filter((b) => b.animal === animal && distance(b.position, placed.position) <= 120).reduce((sum, b) => sum + Math.min(b.herd + b.penned, SPOTS[animal].length), 0);
        expect(shown).toBeGreaterThanOrEqual(SPOTS[animal].length);
        expect(world.resource(AnimalView).shown.get(animal)).toBe(shown);
        await front(`${kind}-full`, placed, 34);
        await frame(`${kind}-behind`, placed.position, 34, placed.heading + 2.6);
        // Those beside the barn, or in a pen, from close by.
        await frame(`${kind}-close`, placed.toWorld(animal === "pigs" ? 4 : placed.width / 2 + 1, animal === "pigs" ? 3 : -2), 14, placed.heading + 0.6);
        deleteStructure(world, placed.id);
    }
    look([0, 0], 5000, 0);
    world.step(1 / 60);
    expect([...world.resource(AnimalView).shown.values()]).toEqual([0, 0, 0]);
    expect(buyVehicle(world, placeSpaceNear(world, [0, 0]), LivestockHauler)).not.toBeNull();
    for (const Model of [FeedMixer, StrawBlower, MilkTanker, LivestockHauler, TrailedManureSpreader]) {
        const tool = world.resource(Vehicles).list.find((v) => v instanceof Model)!;
        await close(`machine-${tool.model.toLowerCase().replaceAll(" ", "-")}`, tool);
    }
});
