import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { BALE_SIZES, balesOn } from "../src/bales";
import { setSellOrder } from "../src/economy/market";
import { Clock } from "../src/economy/clock";
import { createField, type Field, pointInPolygon, setCrop } from "../src/fields";
import { baleProblem, baleStatus, Baling, startBaling } from "../src/fields/baling";
import { countCells } from "../src/fields/cover";
import type { Point2 } from "../src/fields/geometry";
import { harvestStatus, startHarvest } from "../src/fields/harvest";
import { sowProblem } from "../src/fields/sowing";
import { tillProblem } from "../src/fields/tillage";
import { GamePlugin } from "../src/game";
import { collectProblem, collectStatus, baleSaleProblem } from "../src/haul/bales";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, type HayShelter, type Market, type VehicleBarn } from "../src/structures";
import { CUT, DEFAULT_SETTINGS, Ground, PRESETS, regenerate, STRAW } from "../src/terrain";
import { type Baler, CombineHarvester, FlatBaleTrailer, GrainTruck, LargeBaler, MediumBaler, removeVehicle, SelfLoadingBaleTrailer, SmallBaler, TrackedTractor, Vehicles } from "../src/vehicles";
import { startInSummer } from "./dates";
import { placeBarnNear, placeNear, placeSpaceNear } from "./structures-helpers";

// Straw from the combine to the market, in the full game: rows, bales, the shelter and the sale.
// Run by path: `bun test ./tests/baling.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let field: Field;
let tractor: TrackedTractor;
let barn: VehicleBarn;
let shelter: HayShelter;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    // The machines are bought at once, and money and months don't matter here.
    world.resource(Intake).sandbox = true;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    startInSummer(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    field = createField(world, [[-45, -30], [45, -30], [45, 30], [-45, 30]]);
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Draw the game from close by, for the pictures alone. */
async function frame(name: string, [x, z]: Point2, distance: number, yaw: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const camera = app.world.resource(RtsCamera);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    attachTexture(app.world, camera.camera, { width: WIDTH, height: HEIGHT });
    app.world.resource(Clock).paused = true;
    for (let i = 0; i < 3; i++) app.world.step(0.05);
    app.world.resource(Clock).paused = false;
    const image = await captureTexture(app.world, camera.camera);
    detachView(app.world, camera.camera);
    const rgb = new Uint8Array(image.width * image.height * 3);
    for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
}

/** Let game time pass, a second of it a frame, until something is so. */
function until(done: () => boolean, limit = 2500): void {
    for (let seconds = 0; !done(); seconds++) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        app.world.resource(Clock).skip = 1;
        app.world.step(1 / 60);
    }
}

const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);
const cells = (bit: number) => countCells(app.world.resource(Ground).cover, field, bit);
/** Grow a crop and cut it. */
const harvest = (crop: "wheat" | "maize") => {
    setCrop(app.world, field.id, null);
    setCrop(app.world, field.id, crop);
    app.world.step(1 / 60);
    // There is no silo here: its tank starts empty each time.
    app.world.resource(Vehicles).list.find((v): v is CombineHarvester => v instanceof CombineHarvester)!.grain = 0;
    expect(startHarvest(app.world, field.id)).toBe(true);
    until(() => field.soil === "stubble");
};

test("a combine leaves its straw in rows, for every crop but maize", async () => {
    const { world } = app;
    barn = placeBarnNear(world, [0, 0], 90);
    for (const Model of [CombineHarvester, GrainTruck]) buyVehicle(world, barn, Model);
    harvest("maize");
    expect(field.straw).toBeNull();
    expect(cells(STRAW).set).toBe(0);
    until(idle);
    expect(baleProblem(world, field.id)).toBe("There is no straw on it");
    harvest("wheat");
    const straw = field.straw!;
    // About 4 t a hectare, on the strips down the middle of the lanes.
    expect(straw.kg / cells(CUT).set).toBeCloseTo(0.4, 2);
    expect(straw.cells).toBe(cells(STRAW).set);
    expect(cells(STRAW).set / cells(CUT).set).toBeGreaterThan(0.3);
    expect(cells(STRAW).set / cells(CUT).set).toBeLessThan(0.6);
    await frame("straw-rows", [0, 0], 60, 0.7);
    until(idle);
    expect(baleProblem(world, field.id)).toBe("Buy a baler in the shop");
});

test("each baler takes up all the straw and leaves its own bales, all on the field and clear of each other", async () => {
    const { world } = app;
    tractor = buyVehicle(world, placeSpaceNear(world, [0, 0]), TrackedTractor) as TrackedTractor;
    shelter = placeNear(world, "hay-shelter", [0, 0], barn) as HayShelter;
    const loader = buyVehicle(world, placeSpaceNear(world, [0, 0]), SelfLoadingBaleTrailer) as SelfLoadingBaleTrailer;
    for (const [i, Model] of [SmallBaler, MediumBaler, LargeBaler].entries()) {
        if (i > 0) harvest("wheat");
        until(idle);
        const { kg } = field.straw!;
        const baler = buyVehicle(world, placeSpaceNear(world, [0, 0]), Model) as Baler;
        expect(startBaling(world, field.id)).toBe(true);
        expect(sowProblem(world, field.id, "rye")).toBe("Its straw is being baled");
        until(() => baleStatus(world, field.id).state === "working" && field.straw!.kg < kg * 0.5);
        expect(tractor.speed).toBeLessThan(baler.workingSpeed + 0.01);
        await frame(`baling-${baler.bales}`, baler.position, 26, tractor.heading + 2.5);
        await frame(`baling-${baler.bales}-front`, baler.position, 26, tractor.heading + 0.7);
        let before = 1;
        until(() => {
            if (field.straw) before = cells(STRAW).set;
            return field.straw === null;
        });
        // It drove over all of it: hardly anything is left for the end to tidy.
        expect(before / cells(CUT).set).toBeLessThan(0.01);
        expect(cells(STRAW).set).toBe(0);
        const bales = balesOn(world, field.id);
        expect(bales.length * BALE_SIZES[baler.bales].mass + baler.chamber).toBeCloseTo(kg, 3);
        expect(baler.chamber).toBeLessThan(BALE_SIZES[baler.bales].mass);
        for (const [k, { kind, at }] of bales.entries()) {
            expect(kind).toBe(baler.bales);
            expect(pointInPolygon(...at, field.points)).toBe(true);
            for (const other of bales.slice(0, k)) expect(Math.hypot(other.at[0] - at[0], other.at[1] - at[1])).toBeGreaterThan(BALE_SIZES[kind].width);
        }
        expect(tillProblem(world, field.id, "plough")).toBe("Bales lie on it: collect them first");
        await frame(`bales-${baler.bales}`, [0, 0], 70, 0.7);

        // The self-loading trailer comes for them by itself, once the baler is out of the way.
        const { length } = bales;
        const stored = shelter.holds(baler.bales);
        expect(collectProblem(world, baler.bales)).toBeNull();
        until(() => collectStatus(world, field.id).state === "collecting" && balesOn(world, field.id).length < length * 0.6);
        await frame(`collecting-${baler.bales}`, loader.position, 24, loader.heading + 0.9);
        until(() => balesOn(world, field.id).length === 0);
        expect(sowProblem(world, field.id, "rye")).toBeNull();
        until(() => loader.tip > 0.3);
        await frame(`unloading-${baler.bales}`, loader.position, 30, shelter.heading + 0.8);
        until(idle);
        expect(shelter.holds(baler.bales) - stored).toBe(length);
        expect(loader.count).toBe(0);
        expect(world.resource(Baling).jobs).toEqual([]);
        expect(baler.home !== null && !baler.engaged).toBe(true);
        removeVehicle(world, baler);
    }
});

test("a flat trailer takes bales from the shelter to a market that buys straw, for as much as was asked", async () => {
    const { world } = app;
    const market = placeNear(world, "market", [0, 0], barn, 90) as Market;
    const before = shelter.straw;
    setSellOrder(world, market, "straw", 4_100);
    expect(baleSaleProblem(world, market, "straw")).toBe("Buy a bale trailer in the shop");
    const flat = buyVehicle(world, placeSpaceNear(world, [0, 0]), FlatBaleTrailer) as FlatBaleTrailer;
    until(() => flat.count > 6);
    await frame("loading-flat", flat.position, 34, shelter.heading + 0.8);
    until(() => market.trade.straw.bought > 0);
    await frame("selling", flat.position, 34, market.heading + 0.8);
    until(() => market.trade.straw.order === null && idle());
    // Whole bales, so a little over; and what was sold is gone from the shelter.
    expect(market.trade.straw.bought).toBeGreaterThanOrEqual(4_100);
    expect(market.trade.straw.bought).toBeLessThan(4_500);
    expect(before - shelter.straw).toBeCloseTo(market.trade.straw.bought, 6);
    expect(market.trade.straw.paid / market.trade.straw.bought).toBeGreaterThan(0.3);
    expect(flat.count === 0 && flat.home !== null).toBe(true);

    // Asked for all there is, it goes on until the shelter is empty.
    setSellOrder(world, market, "straw", Infinity);
    until(() => shelter.straw === 0 && idle(), 6000);
    expect(baleSaleProblem(world, market, "straw")).toBe("There are no straw bales in the hay shelter");
    expect(market.trade.straw.bought).toBeCloseTo(before, 6);
    setSellOrder(world, market, "straw", 0);
});
