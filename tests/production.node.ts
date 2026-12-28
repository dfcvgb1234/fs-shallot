import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock } from "../src/economy/clock";
import { setSellOrder } from "../src/economy/market";
import { Money } from "../src/economy/money";
import { GamePlugin } from "../src/game";
import { GoodsHaul } from "../src/haul/goods";
import { type GrainMill, PRODUCTION_KINDS, RECIPES, setSupplied, standstill, statusText } from "../src/production";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, deleteStructure, type Market, type Silo, type Structure, type VehicleBarn } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { FlatBaleTrailer, GrainTruck, TrackedTractor, Vehicles } from "../src/vehicles";
import { startInSummer } from "./dates";
import { placeBarnNear, placeNear } from "./structures-helpers";
import { structureView } from "../src/view/structures";

// Wheat from the silo to a mill, and its flour to a market that pays for it, in the full game. The rules of productions
// are checked in src/production/production.test.ts. Run by path: `bun test ./tests/production.node.ts`.
// SHALLOT_CAPTURE_DIR also writes PPM frames, of each production as well.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 6 : 3));
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let barn: VehicleBarn;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    // Without weather as well.
    startInSummer(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    barn = placeBarnNear(world, [0, 0], 60);
});
afterAll(() => app?.dispose());

/** Draw a building from in front and to its side, for the pictures alone. */
async function frame(name: string, { position: [x, z], heading }: Structure, distance: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const { world } = app;
    const camera = world.resource(RtsCamera);
    const yaw = heading + 0.6;
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    attachTexture(world, camera.camera, { width: WIDTH * 2, height: HEIGHT * 2 });
    const clock = world.resource(Clock);
    clock.paused = true;
    for (let i = 0; i < 3; i++) world.step(0.05);
    clock.paused = false;
    const { rgba, width, height } = await captureTexture(world, camera.camera);
    detachView(world, camera.camera);
    const rgb = new Uint8Array(width * height * 3);
    for (let p = 0; p < width * height; p++) rgb.set(rgba.subarray(p * 4, p * 4 + 3), p * 3);
    await Bun.write(`${dir}/production-${name}.ppm`, new Blob([`P6\n${width} ${height}\n255\n`, rgb]));
}

/** Let game time pass, two seconds of it a frame, until something is so. */
function until(done: () => boolean, limit = 3000): void {
    const { world } = app;
    const clock = world.resource(Clock);
    const start = clock.elapsed;
    while (!done()) {
        if (clock.elapsed - start > limit) throw new Error(`still waiting after ${limit} s: ${world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        clock.skip = 2;
        world.step(1 / 60);
    }
}

test("a mill is brought wheat from the silo, and its flour is taken to a market and paid for", async () => {
    const { world } = app;
    const silo = placeNear(world, "silo", [0, 0], barn) as Silo;
    const mill = placeNear(world, "grain-mill", [0, 0], barn) as GrainMill;
    const market = placeNear(world, "market", [0, 0], barn) as Market;
    for (const Model of [GrainTruck, TrackedTractor, FlatBaleTrailer]) expect(buyVehicle(world, barn, Model)).not.toBeNull();
    silo.putIn("wheat", 30_000);
    for (const good of ["rye", "oats"] as const) setSupplied(world, mill, good, false);
    expect(standstill(world, mill)).toBe("no-input");
    const before = world.resource(Money).balance;
    setSellOrder(world, market, "flour", 2_000);

    until(() => mill.stockOf("wheat") > 1_000);
    await frame("supplied", mill, 60);
    until(() => mill.stockOf("flour") > 100);
    expect(statusText(world, mill)).toBe("Making flour");
    until(() => market.trade.flour.order === null && market.trade.flour.unpaid === 0);
    await frame("sold", market, 60);
    until(() => world.resource(GoodsHaul).jobs.length === 0 && mill.left("wheat") < 1e-6);

    const { flour } = market.trade;
    expect(flour.bought).toBeCloseTo(2_000, 3);
    // Every liter became flour, or is still in the silo.
    const milled = 30_000 - silo.grain;
    expect(milled).toBeGreaterThan(4_000);
    expect(mill.stockOf("flour") + flour.bought).toBeCloseTo(milled * 0.6, 2);
    const { cost, rate } = RECIPES["grain-mill"];
    expect(world.resource(Money).balance - before).toBeCloseTo(flour.paid - (milled / rate) * cost, 2);
    expect(flour.paid).toBeGreaterThan(3_000);
    for (const { id } of [silo, mill, market]) deleteStructure(world, id);
});

test("each production stands on the map, and is seen", async () => {
    const { world } = app;
    for (const kind of PRODUCTION_KINDS) {
        const building = placeNear(world, kind, [0, 0], barn);
        expect(structureView(world, building).entities.length).toBeGreaterThan(0);
        world.step(1 / 60);
        await frame(kind, building, 42);
        deleteStructure(world, building.id);
    }
});
