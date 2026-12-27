import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock, MONTH, today } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { buySupply, supplyCost } from "../src/economy/supplies";
import { createField, type Field } from "../src/fields";
import { countCells } from "../src/fields/cover";
import { refillProblem } from "../src/fields/refill";
import { sowProblem, sowStatus, startSowing } from "../src/fields/sowing";
import { startTreatment, treatProblem, treatStatus } from "../src/fields/treatment";
import { GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, type LiquidTank, type SeedSilo, type Structure, type VehicleBarn } from "../src/structures";
import { CROP, DEFAULT_SETTINGS, Ground, PRESETS, regenerate } from "../src/terrain";
import { SmallSeedDrill, SmallSprayer, TrackedTractor, Vehicles } from "../src/vehicles";
import { placeBarnNear, placeSpaceNear, placeSupplies } from "./structures-helpers";
import { setMonth } from "./dates";

// Seed and herbicide out of the farm's own stores, in the full game and outside the sandbox. What a tool does with
// leftovers and an empty store is checked in src/fields/supplies.test.ts.
// Run by path: `bun test ./tests/supplies.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
const WIDTH = 960;
const HEIGHT = 540;
const AREA = 12_000;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let barn: VehicleBarn;
let field: Field;
let silo: SeedSilo;
let drill: SmallSeedDrill;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    // March, and no rain.
    setMonth(world, 2);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    field = createField(world, [[-60, -50], [60, -50], [60, 50], [-60, 50]]);
    world.step(1 / 60);
    barn = placeBarnNear(world, [0, 0], 110);
    buyVehicle(world, barn, TrackedTractor);
    drill = buyVehicle(world, barn, SmallSeedDrill) as SmallSeedDrill;
});
afterAll(() => app?.dispose());

/** Let game time pass, two seconds of it a frame, until something is so. */
function until(done: () => boolean, limit = MONTH * 2): void {
    const clock = app.world.resource(Clock);
    for (const start = clock.elapsed; !done(); ) {
        if (clock.elapsed - start > limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        clock.skip = 2;
        app.world.step(1 / 60);
    }
}

/** Draw a building from in front of it. Drawing is slow without a GPU, so it is done for the pictures alone. */
async function frame(name: string, building: Structure, distance: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const { world } = app;
    const camera = world.resource(RtsCamera);
    const [x, z] = building.position;
    const yaw = building.heading + 0.5;
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    attachTexture(world, camera.camera, { width: WIDTH, height: HEIGHT });
    world.resource(Clock).paused = true;
    for (let i = 0; i < 6; i++) world.step(0.05);
    world.resource(Clock).paused = false;
    const image = await captureTexture(world, camera.camera);
    detachView(world, camera.camera);
    const rgb = new Uint8Array(image.width * image.height * 3);
    for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
}

const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);

test("a drill fills at the seed silo, runs out, fills again and finishes, with exactly the seed that is gone", async () => {
    const { world } = app;
    expect(sowProblem(world, field.id, "barley")).toBe("Build a seed silo first, to keep barley seed in");
    silo = placeSupplies<SeedSilo>(world, "seed-silo", {}, [0, 0], barn);
    expect(startSowing(world, field.id, "barley")).toBe(false);
    const money = world.resource(Money);
    const had = money.balance;
    expect(buySupply(world, silo, "barley-seed", 1000)).toBe(true);
    expect(had - money.balance).toBeCloseTo(supplyCost(world, "barley-seed", 1000), 6);
    const { balance } = money;

    // A tank for less than the 240 L the field takes.
    Object.assign(drill, { tank: 150 });
    expect(startSowing(world, field.id, "barley")).toBe(true);
    let fillings = 0;
    let filling = false;
    let sown = 0;
    until(() => {
        const now = world.resource(Vehicles).list.some((v) => v.task === "Filling up at the seed silo");
        if (now && !filling) fillings++;
        filling = now;
        expect(refillProblem(world, field.id)).toBeNull();
        // At any moment, what is out of the silo is in the drill or on the field.
        const { set } = countCells(world.resource(Ground).cover, field, CROP);
        expect(set).toBeGreaterThanOrEqual(sown);
        sown = set;
        return sowStatus(world, field.id).state === "none" && idle();
    });
    expect(fillings).toBe(2);
    const { set, total } = countCells(world.resource(Ground).cover, field, CROP);
    expect(set / total).toBeGreaterThan(0.995);
    const used = 1000 - silo.stockOf("barley-seed") - drill.hold.amount;
    console.info(`${used.toFixed(1)} L of seed on ${AREA / 10_000} ha, ${drill.hold.amount.toFixed(1)} L left in the drill`);
    expect(Math.abs(used / (set * 0.02) - 1)).toBeLessThan(0.02);
    expect(drill.hold.amount).toBeLessThan(25);
    // It was paid when it was bought.
    expect(money.balance).toBe(balance);
    await frame("seed-silo", silo, 40);
});

test("a sprayer puts fertilizer back in its tank before it takes on herbicide", async () => {
    const { world } = app;
    const sprayer = buyVehicle(world, placeSpaceNear(world, [0, 0], 120), SmallSprayer) as SmallSprayer;
    sprayer.hold.put("liquid-fertilizer", 300);
    const fertilizer = placeSupplies<LiquidTank>(world, "liquid-tank", {}, [0, 0], barn);
    expect(treatProblem(world, field.id, "herbicide")).not.toBeNull();
    const herbicide = placeSupplies<LiquidTank>(world, "liquid-tank", { herbicide: 1000 }, [0, 0], barn);
    const clock = world.resource(Clock);
    // The middle of April, when the weeds are up.
    const now = today(world);
    clock.elapsed += Math.max(0, Math.floor(now / 12) * 12 + 3.6 - now) * MONTH;
    world.step(1 / 60);
    expect(treatProblem(world, field.id, "herbicide")).toBeNull();
    expect(startTreatment(world, field.id, "herbicide")).toBe(true);
    until(() => treatStatus(world, field.id).state === "none" && idle());
    expect(field.growth!.sprayed).not.toBeNull();
    expect(fertilizer.stockOf("liquid-fertilizer")).toBeCloseTo(300, 6);
    expect(sprayer.hold.good).toBe("herbicide");
    const used = 1000 - herbicide.stockOf("herbicide") - sprayer.hold.amount;
    console.info(`${used.toFixed(1)} L of herbicide on ${AREA / 10_000} ha`);
    expect(Math.abs(used / (AREA * 0.02) - 1)).toBeLessThan(0.02);
    await frame("liquid-tank", herbicide, 36);
});
