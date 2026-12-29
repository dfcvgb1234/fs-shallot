import { afterEach, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { Haul } from "../src/haul";
import { setSellOrder } from "../src/economy/market";
import { Loading } from "../src/haul/loading";
import { sellProblem } from "../src/haul/goods";
import type { GrainMill } from "../src/production";
import { addStructure, assignBay, type FlatStorage, isStore, type Market, parkVehicle } from "../src/structures";
import { CombineHarvester, GrainTrailer, GrainTruck, type Harvester, isLoader, type Loader, LoaderRowCropTractor, UtilityTractor, type Vehicle, Vehicles, WheelLoader } from "../src/vehicles";
import { driverOf, freeDrivers, hasLentDriver, Workers } from "../src/workers";
import { Terrain } from "../src/terrain";
import { type Farm, openFarm } from "./farm";

// A flat grain storage: two grains kept apart in one building. What it is by itself is checked in src/structures/flat-storage.test.ts.
// Run by path: `bun test ./tests/flat-storage.test.ts`. With SHALLOT_CAPTURE_DIR set it draws the game too, and writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
let sim: Farm;
afterEach(() => sim?.dispose());

test("two grains cut at the same time go in a compartment each, and none is lost or mixed", async () => {
    sim = await openFarm({ month: 6, money: 1_000_000 });
    const { world } = sim;
    const wheat = sim.field([[-120, -50], [-5, -50], [-5, 50], [-120, 50]], { crop: "wheat" });
    const barley = sim.field([[5, -50], [120, -50], [120, 50], [5, 50]], { crop: "barley" });
    const { machines, buildings } = sim.farm({ around: 140, machines: [CombineHarvester, CombineHarvester, GrainTruck, GrainTruck], buildings: ["flat-storage"], workers: 5 });
    const storage = buildings[0] as FlatStorage;
    expect(sim.send({ type: "divideStorage", storage: storage.id, count: 2 })).toBeNull();
    expect(sim.send({ type: "harvest", field: wheat.id })).toBeNull();
    expect(sim.send({ type: "harvest", field: barley.id })).toBeNull();
    let both = false;
    let refused: string | null = null;
    const combines = machines.slice(0, 2) as Harvester[];
    const total = () => storage.compartments.reduce((sum, c) => sum + c.grain, 0) + combines.reduce((sum, c) => sum + c.grain, 0) + machines.reduce((sum, v) => sum + (v instanceof GrainTruck ? v.bed.load : 0), 0);
    let most = 0;
    sim.until(() => sim.idle, {
        each() {
            const docked = world.resource(Haul).jobs.filter((job) => job.docked);
            if (docked.length) refused ??= sim.send({ type: "divideStorage", storage: storage.id, count: 4 });
            both ||= new Set(docked.map((job) => job.dock)).size === 2;
            expect(total()).toBeGreaterThan(most - 1);
            most = Math.max(most, total());
        },
    });
    expect(storage.compartments.map((c) => c.holds).sort()).toEqual(["barley", "wheat"]);
    for (const compartment of storage.compartments) expect(compartment.grain).toBeGreaterThan(5000);
    expect(refused!).toBe("A vehicle is at work in it");
    expect(both).toBe(true);
    // They count as the farm's, once.
    expect(sim.stock("wheat") + sim.stock("barley")).toBeCloseTo(most, 0);
    expect(isStore(storage)).toBe(false);
    // Nobody is there now.
    expect(sim.send({ type: "divideStorage", storage: storage.id, count: 1 })).toContain("takes up 2 compartments");
    expect(sim.send({ type: "divideStorage", storage: storage.id, count: 4 })).toBeNull();
    expect(sim.send({ type: "reserveCompartment", storage: storage.id, compartment: 0, grain: "rye" })).toContain("There is");
    expect(sim.send({ type: "reserveCompartment", storage: storage.id, compartment: 2, grain: "rye" })).toBeNull();
    expect(storage.compartments[2]!.reserved).toBe("rye");
});

/** A farm with wheat and barley in two compartments and a market, and nothing in the fields. With `kept` its loader is in the building's own space. */
async function stocked({ machines, kept, workers = 0, wheat = 100_000 }: { machines: readonly (new () => Vehicle)[]; kept: boolean; workers?: number; wheat?: number }) {
    sim = await openFarm({ month: 6, money: 1_000_000 });
    const { world } = sim;
    const farm = sim.farm({ around: 60, machines, buildings: ["flat-storage"], workers });
    const storage = farm.buildings[0] as FlatStorage;
    storage.divide(2);
    storage.compartments[0]!.receive(wheat, "wheat");
    storage.compartments[1]!.receive(100_000, "barley");
    const loader = farm.machines.find(isLoader) as Loader;
    if (kept) {
        assignBay(world, loader, { parking: storage, bay: 0 });
        parkVehicle(world, loader);
    }
    const market = addStructure(world, "market", [250, 0], 0) as Market;
    const trucks = farm.machines.filter((v): v is GrainTruck => v instanceof GrainTruck);
    /** all the wheat there is on the farm, wherever it is */
    const total = () => storage.compartments[0]!.totalOf("wheat") + trucks.reduce((sum, v) => sum + v.bed.load, 0);
    const job = () => world.resource(Loading).jobs[0];
    return { world, storage, loader, market, trucks, total, job };
}

for (const [Model, name] of [[WheelLoader, "wheel loader"], [LoaderRowCropTractor, "tractor with a front loader"]] as const)
    test(`a farmer alone sells with a ${name} kept in the building: the truck stands without a driver while it is loaded`, async () => {
        const { world, storage, loader, market, trucks, total, job } = await stocked({ machines: [Model, GrainTruck], kept: true });
        const [truck] = trucks as [GrainTruck];
        setSellOrder(world, market, "wheat", 10_000);
        const before = total();
        sim.until(() => job()?.stage === "scooping" && job()!.docked);
        await sim.picture(`flat-${Model.name}-scooping`, storage.toWorld(-4, 6), 34, storage.heading + 0.5, 0.45);
        expect([driverOf(world, loader), driverOf(world, truck), hasLentDriver(world, truck), freeDrivers(world)]).toEqual(["You", null, true, 0]);
        sim.until(() => job()?.stage === "emptying" && loader.tipped > 0.6 && loader.bucket.load > 0, { stride: 0.1 });
        await sim.picture(`flat-${Model.name}-emptying`, truck.position, 24, storage.heading + 0.5, 0.45);
        // The bucket is over the bed, and the loader clear of it.
        const local = ([x, z]: readonly [number, number]) => storage.toLocal(x, z);
        const mouth = local(loader.toWorld(0, loader.emptiesAt));
        const middle = local(truck.position);
        expect(Math.abs(mouth[0] - middle[0])).toBeLessThan(truck.width / 2);
        expect(Math.abs(mouth[1] - middle[1])).toBeLessThan(truck.length / 2);
        let sold = false;
        sim.until(() => market.trade.wheat.order === null && sim.idle, {
            each() {
                sold ||= truck.bed.load > 9_999;
                if (!sold) expect(total()).toBeCloseTo(before, 0);
                expect(freeDrivers(world)).toBeGreaterThanOrEqual(0);
            },
        });
        expect(storage.compartments[0]!.grain).toBeCloseTo(90_000, 0);
        expect([storage.compartments[0]!.lifted, loader.bucket.load, truck.bed.load]).toEqual([0, 0, 0]);
        expect(job()).toBeUndefined();
        expect([loader.engaged, loader.task]).toEqual([false, null]);
        expect(world.resource(Workers).swaps).toEqual([]);
        expect(storage.bays[0]).toBe(loader);
    });

test("without a loader grain goes in but not out, and a farmer alone can't use one that is kept elsewhere", async () => {
    const { world, storage, market } = await stocked({ machines: [GrainTruck], kept: false });
    setSellOrder(world, market, "wheat", 10_000);
    sim.run(10);
    expect(sellProblem(world, market, "wheat")).toBe("Buy a wheel loader, or a row-crop tractor with a front loader, to load grain from the flat grain storage");
    expect([sim.idle, storage.compartments[0]!.grain]).toEqual([true, 100_000]);
    sim.dispose();

    const other = await stocked({ machines: [WheelLoader, GrainTruck], kept: false });
    setSellOrder(other.world, other.market, "wheat", 10_000);
    sim.run(10);
    expect(sellProblem(other.world, other.market, "wheat")).toContain("The loader is kept elsewhere, so it needs a worker of its own");
    expect(sim.idle).toBe(true);
});

test("a loader from elsewhere comes with a worker of its own, and drives home when all is loaded", async () => {
    const { world, storage, loader, market, trucks, job } = await stocked({ machines: [WheelLoader, GrainTruck], kept: false, workers: 1 });
    setSellOrder(world, market, "wheat", 10_000);
    sim.until(() => job()?.stage === "emptying");
    expect([driverOf(world, loader) !== null, driverOf(world, trucks[0]!) !== null, world.resource(Workers).swaps]).toEqual([true, true, []]);
    const home = { ...loader.home! };
    sim.until(() => market.trade.wheat.order === null && sim.idle);
    expect(loader.home).toEqual(home);
    expect(storage.compartments[0]!.grain).toBeCloseTo(90_000, 0);
});

test("it loads every truck that stands there, and the one that lent its driver leaves once the loader is back", async () => {
    const { world, storage, loader, market, trucks, job } = await stocked({ machines: [WheelLoader, GrainTruck, GrainTruck], kept: true, workers: 1 });
    setSellOrder(world, market, "wheat", 1_000_000);
    let [together, waited, wrong] = [false, false, false];
    /** who left the building first, and whether the loader was still out then */
    let left: Vehicle | null = null;
    let lender: Vehicle | null = null;
    sim.until(() => left !== null && !hasLentDriver(world, left) && lender !== null && lender.moving && job()?.stage !== "emptying", {
        each() {
            const swap = world.resource(Workers).swaps[0];
            lender ??= swap?.from ?? null;
            const stand = trucks.filter((t) => !t.moving && t.task !== null);
            together ||= stand.length === 2 && !!swap;
            left ??= trucks.find((t) => t.moving && t.bed.load > 1000) ?? null;
            waited ||= lender !== null && lender.task === "Waiting for its driver, who is loading";
            // It never drives while its driver is on the loader.
            wrong ||= trucks.some((t) => hasLentDriver(world, t) && t.moving);
            expect(freeDrivers(world)).toBeGreaterThanOrEqual(0);
        },
    });
    expect([together, waited, wrong]).toEqual([true, true, false]);
    // The other went first, with its own driver.
    expect(left!).not.toBe(lender!);
    expect(loader.task).toBeNull();
    expect(storage.compartments[0]!.lifted).toBe(0);
});

test("a worker who is free takes over the truck, and the loader goes on", async () => {
    const { world, market, trucks, job, loader } = await stocked({ machines: [WheelLoader, GrainTruck], kept: true, workers: 2 });
    setSellOrder(world, market, "wheat", 10_000);
    sim.until(() => job()?.stage === "emptying");
    const [truck] = trucks as [GrainTruck];
    const who = driverOf(world, loader);
    expect(hasLentDriver(world, truck)).toBe(true);
    sim.until(() => truck.moving);
    expect(hasLentDriver(world, truck)).toBe(false);
    expect([driverOf(world, loader), loader.task !== null]).toEqual([who, true]);
    sim.run(0.2);
    expect(driverOf(world, truck)).not.toBeNull();
    expect(driverOf(world, truck)).not.toBe(who);
    sim.until(() => market.trade.wheat.order === null && sim.idle);
});

test("a tractor with a front loader doesn't haul from the building it has to load at, but another one does", async () => {
    const { world, market } = await stocked({ machines: [LoaderRowCropTractor, GrainTrailer], kept: true, workers: 2 });
    setSellOrder(world, market, "wheat", 10_000);
    sim.run(10);
    expect(sim.idle).toBe(true);
    expect(sellProblem(world, market, "wheat")).toBe("Waiting for a free truck or tractor: the one with the front loader has to load");
    sim.dispose();

    const other = await stocked({ machines: [LoaderRowCropTractor, UtilityTractor, GrainTrailer], kept: true, workers: 2 });
    setSellOrder(other.world, other.market, "wheat", 10_000);
    sim.until(() => other.market.trade.wheat.order === null && sim.idle);
    expect(other.storage.compartments[0]!.grain).toBeCloseTo(90_000, 0);
});

test("a mill is brought grain from it", async () => {
    const { world, storage, total } = await stocked({ machines: [WheelLoader, GrainTruck], kept: true });
    const mill = addStructure(world, "grain-mill", [200, 80], 0) as GrainMill;
    const before = total();
    sim.until(() => mill.stockOf("wheat") + mill.stockOf("flour") > 1000);
    expect(storage.compartments[0]!.grain).toBeLessThan(before - 1000);
});

test("nobody is left hanging when the order is called off, the building is pulled down or the map changes midway", async () => {
    for (const what of ["order", "building", "map"] as const) {
        const { world, storage, loader, market, trucks, total, job } = await stocked({ machines: [WheelLoader, GrainTruck], kept: what !== "building", workers: 1 });
        setSellOrder(world, market, "wheat", 10_000);
        sim.until(() => job()?.stage === "reaching");
        expect(loader.bucket.load).toBeGreaterThan(1000);
        const before = total();
        if (what === "order") market.trade.wheat.order = null;
        if (what === "building") expect(sim.send({ type: "demolish", building: storage.id })).toBeNull();
        if (what === "map") world.resource(Terrain).version++;
        sim.until(() => sim.idle && !loader.engaged);
        sim.run(1);
        expect(job()).toBeUndefined();
        expect([loader.task, loader.bucket.load, trucks[0]!.task]).toEqual([null, 0, null]);
        expect([world.resource(Workers).swaps, freeDrivers(world)]).toEqual([[], 2]);
        if (what === "order") expect(total()).toBeCloseTo(before, 0);
        expect(world.resource(Vehicles).list).toContain(loader);
        sim.dispose();
    }
});
