import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { acceptContract, contractProgress, type ContractWork, Contracts, type FieldContract, lacks, makeOffers, startWork } from "../src/contracts";
import { Auctions } from "../src/countryside/auction";
import { Land, type Plot } from "../src/countryside/land";
import { Clock, MONTH, today } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { createField, type Field, plant, polygonArea, standingRipe } from "../src/fields";
import { center } from "../src/fields/geometry";
import { GamePlugin } from "../src/game";
import { bedOf, Haul } from "../src/haul";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, type Market, type SeedSilo, type Silo } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { CombineHarvester, GrainTruck, Harvester, SmallSeedDrill, TrackedTractor, Vehicles } from "../src/vehicles";
import { setMonth } from "./dates";
import { placeBarnNear, placeNear, placeSupplies, staff } from "./structures-helpers";

// Work on a neighbour's fields with the player's machines, in the full game and outside the sandbox: whose the seed and
// the grain are. The rules for offers, pay and deadlines are checked in src/contracts/contracts.test.ts.
// Run by path: `bun test ./tests/contracts.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let toSow: Field;
let toCut: Field;
let market: Market;
let silo: Silo;
let seeds: SeedSilo;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    // March, and no rain.
    setMonth(world, 2);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    world.resource(Money).balance = 2_000_000;
    // Two of Ashworth's fields, side by side.
    toSow = createField(world, [[-90, -40], [-10, -40], [-10, 40], [-90, 40]], { id: 4000, owner: 1 });
    toCut = createField(world, [[10, -40], [90, -40], [90, 40], [10, 40]], { id: 4001, owner: 1 });
    world.step(1 / 60);
    const barn = placeBarnNear(world, [0, 0], 120);
    buyVehicle(world, barn, TrackedTractor);
    buyVehicle(world, barn, SmallSeedDrill);
    const other = placeBarnNear(world, [0, 0], 120);
    buyVehicle(world, other, CombineHarvester);
    buyVehicle(world, other, GrainTruck);
    silo = placeNear(world, "silo", [0, 0], barn, 100) as Silo;
    market = placeNear(world, "market", [0, 0], barn, 100) as Market;
    Object.assign(silo, { crop: "wheat", grain: 5000 });
    seeds = placeSupplies<SeedSilo>(world, "seed-silo", { "wheat-seed": 500, "rye-seed": 500, "barley-seed": 500, "oats-seed": 500, "maize-seed": 500 }, [0, 0], barn, 100);
    staff(world, 2);
    world.step(1 / 60);
    // Only now is the land somebody's: a piece of the player's, and Ashworth's. No auction is to come of it.
    const plot = (id: number, owner: number, points: Plot["points"]) => ({ id, owner, points, usable: polygonArea(points), price: 50_000, byRoad: true }) as unknown as Plot;
    world.resource(Auctions).next = Infinity;
    Object.assign(world.resource(Land), {
        enforced: true,
        neighbours: [{ id: 1, name: "Ashworth" }],
        plots: [plot(1, 0, [[-300, -300], [300, -300], [300, -50], [-300, -50]]), plot(2, 1, [[-100, -45], [100, -45], [100, 45], [-100, 45]])],
    });
    // No offers but those asked for here.
    world.resource(Contracts).nextLook = Infinity;
});
afterAll(() => app?.dispose());

const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task) && app.world.resource(Haul).jobs.length === 0;

/** Let game time pass, two seconds of it a frame, until something is so. */
function until(done: () => boolean, limit = MONTH * 3): void {
    const clock = app.world.resource(Clock);
    for (const start = clock.elapsed; !done(); ) {
        if (clock.elapsed - start > limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        clock.skip = 2;
        app.world.step(1 / 60);
    }
}

/** Draw a field from above. Drawing is slow without a GPU, so it is done for the pictures alone. */
async function frame(name: string, field: Field) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const { world } = app;
    const camera = world.resource(RtsCamera);
    const [x, z] = center(field.points);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance: 130, shownDistance: 130 });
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

/** Have the neighbour offer some work on a field, take it and send the machines. */
function take(field: Field, kind: ContractWork): FieldContract {
    const { world } = app;
    makeOffers(world);
    const contract = world.resource(Contracts).list.find((c): c is FieldContract => c.kind === kind && "field" in c && c.field === field.id && c.state === "offered");
    if (!contract) throw new Error(`no offer to ${kind}: ${world.resource(Contracts).list.map((c) => c.kind).join(", ")}`);
    expect(lacks(world, contract)).toEqual([]);
    expect(acceptContract(world, contract.id)).toBe(true);
    expect(startWork(world, contract)).toBe(true);
    return contract;
}

/** Wait for the end of a contract, and see that all of its pay comes at that moment. */
function paidFor(contract: FieldContract): void {
    const { world } = app;
    const money = world.resource(Money);
    let before = 0;
    until(() => {
        if (contract.state === "ended") return true;
        before = money.balance;
        return false;
    });
    expect([contract.outcome, contract.paid]).toEqual(["done", contract.pay]);
    expect(contract.pay).toBeGreaterThan(500);
    expect(money.balance - before).toBeCloseTo(contract.pay, 3);
}

test("the player's drill sows a neighbour's field, with none of the player's seed", async () => {
    const { world } = app;
    const drill = world.resource(Vehicles).list.find((v) => v instanceof SmallSeedDrill) as SmallSeedDrill;
    const had = [{ ...seeds.stock }, drill.hold.amount];
    const contract = take(toSow, "sow");
    until(() => contractProgress(world, contract) > 0.4);
    await frame("contract-sowing", toSow);
    paidFor(contract);
    expect([toSow.crop, toSow.owner]).toEqual([contract.crop, 1]);
    until(idle);
    expect([{ ...seeds.stock }, drill.hold.amount]).toEqual(had);
});

test("a neighbour's harvest is cut and brought to the market for its pay, and none of it is the player's", async () => {
    const { world } = app;
    // On to July, with wheat standing ripe.
    setMonth(world, 6);
    world.step(1 / 60);
    plant(world, toCut.id, "wheat", { ...standingRipe("wheat", today(world)), spoils: today(world) + 2 });
    const contract = take(toCut, "harvest");
    expect(contract.market).toBe(market);
    const combine = world.resource(Vehicles).list.find((v) => v instanceof Harvester) as Harvester;
    until(() => combine.grain > 1000);
    expect(combine.contract).toBe(contract.id);
    await frame("contract-harvest", toCut);
    paidFor(contract);
    until(() => idle() && market.heap + silo.heap === 0);
    const { delivered, area } = contract;
    console.info(`${delivered.toFixed(0)} L off ${(area / 10_000).toFixed(2)} ha to the market, for €${contract.pay}`);
    // A liter to each square meter.
    expect(delivered / area).toBeGreaterThan(0.95);
    expect(delivered / area).toBeLessThan(1.05);
    // The farm has just what it had, on wheels too, and sold nothing.
    expect(silo.grain).toBe(5000);
    for (const v of world.resource(Vehicles).list) expect(v instanceof Harvester ? v.grain : (bedOf(v)?.load ?? 0)).toBeLessThan(1);
    expect([market.trade.wheat.bought, market.trade.wheat.paid]).toEqual([0, 0]);
    expect(world.resource(Contracts).earned.amount).toBeGreaterThanOrEqual(contract.pay);
});
