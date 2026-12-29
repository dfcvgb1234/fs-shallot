import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Land, type Plot } from "../countryside/land";
import { cutAt, tend } from "../countryside/neighbours";
import { Clock, MONTH, today } from "../economy/clock";
import { advanceMarkets, priceNow, setSellOrder, Trade } from "../economy/market";
import { Money } from "../economy/money";
import { assets } from "../economy/net-worth";
import { contractPay, CONTRACT_SIZES } from "../economy/prices";
import { type Crop, createField, CROP_TYPES, type Field, Fields, ownFields, plant, polygonArea, sowing, standingRipe, syncCover } from "../fields";
import { harvestProblem, HarvestPlugin, harvestStatus } from "../fields/harvest";
import { irrigateProblem } from "../fields/irrigation";
import { mowingProblem } from "../fields/mowing";
import type { Point2 } from "../fields/geometry";
import { sowProblem, sowStatus, sowStep } from "../fields/sowing";
import { tillProblem, tillStep } from "../fields/tillage";
import { treatProblem, treatStep } from "../fields/treatment";
import { bedOf, fetchProblem, Haul, haulStep, saleProblem } from "../haul";
import { KeptGoods } from "../haul/goods-jobs";
import { Intake } from "../planning/intake";
import { Farmhouse, Market, type Parking, Silo, type Structure, Structures, VehicleBarn } from "../structures";
import { DEFAULT_SETTINGS, Ground, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { advanceVehicles, CombineHarvester, GrainTruck, Harvester, SmallCultivator, SmallSeedDrill, SmallSprayer, SmallSpreader, TrackedTractor, UtilityTractor, type Vehicle, VehicleJobs, Vehicles } from "../vehicles";
import { setWeather, withoutWeather } from "../weather/state";
import { hire, Workers } from "../workers";
import {
    acceptContract,
    acceptProblem,
    type Contract,
    contractOn,
    Contracts,
    contractsStep,
    contractProgress,
    type ContractWork,
    type CropContract,
    dropContracts,
    type FieldContract,
    giveUp,
    lacks,
    makeOffers,
    mayWork,
    monthsFor,
    needsText,
    offerField,
    offerStubble,
    payFor,
    sizeFor,
    startProblem,
    startWork,
    waysFor,
} from ".";

interface Farm {
    world: World;
    /** Ashworth's field of a hectare */
    field: Field;
    market: Market;
    silo: Silo;
    to(month: number): void;
    /** Let everything run until something is so. */
    until(done: () => boolean, limit?: number): void;
    /** Have Ashworth give away work on the field. */
    offer(kind: ContractWork, more?: Partial<FieldContract>): FieldContract;
    order(more?: Partial<CropContract>): CropContract;
    money(): number;
}

const plotOf = (id: number, owner: number | null, [x0, z0, x1, z1]: readonly [number, number, number, number]): Plot =>
    ({ id, owner, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], usable: (x1 - x0) * (z1 - z0), price: 50_000, byRoad: true }) as unknown as Plot;

/** A player's farm beside a neighbour's field, with machines two to a barn, a silo and a market, in March. */
async function onFarm(machines: Vehicle[], check: (farm: Farm) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        withoutWeather(world);
        let nextId = 1000;
        const put = <S extends Structure>(structure: S, at: Point2, heading = 0): S => {
            Object.assign(structure, { id: nextId++, position: at, heading, construction: null });
            world.resource(Structures).list.push(structure);
            return structure;
        };
        const to = (month: number) => void (world.resource(Clock).elapsed += (month - today(world)) * MONTH);
        const barns: Parking[] = [];
        machines.forEach((vehicle, i) => {
            if (i % 2 === 0) barns.push(put(new VehicleBarn(), [-60 - 40 * barns.length, -60]));
            const barn = barns.at(-1)!;
            Object.assign(vehicle, { id: i + 1, home: { parking: barn.id, bay: i % 2 } });
            barn.bays[i % 2] = vehicle;
            const { at, heading } = barn.bayPose(i % 2);
            vehicle.place(at, heading);
            world.resource(Vehicles).list.push(vehicle);
        });
        const house = put(new Farmhouse(), [400, 400]);
        for (let i = 0; i < 2; i++) hire(world, house, "permanent")!.reckoned = Infinity;
        world.resource(Workers).version++;
        const flat = (level: number) => new Float32Array(RESOLUTION * RESOLUTION).fill(level);
        const map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: flat(5), waterDistance: flat(500), min: 5, max: 5 } as unknown as Heightmap;
        world.resource(Terrain).map = map;
        Object.assign(world.resource(Land), { enforced: true, neighbours: [{ id: 1, name: "Ashworth" }, { id: 2, name: "Bramwell" }], plots: [plotOf(1, 0, [-300, -300, -5, 300]), plotOf(2, 1, [-4, -4, 124, 84])] });
        const field = createField(world, [[0, 0], [120, 0], [120, 80], [0, 80]], { id: 4000, owner: 1 });
        world.resource(Ground).cover.reset(1024);
        syncCover(world, map);
        to(2.5);
        const market = put(new Market(), [60, 250], Math.PI);
        const silo = put(new Silo(), [-150, 80], Math.PI / 2);
        silo.grain = 50_000;
        silo.crop = "wheat";
        const steps = [sowStep, tillStep, treatStep, haulStep];
        for (const step of steps) step(world, 0);
        const harvest = () => HarvestPlugin.systems![0]!.update!(world);
        harvest();
        world.resource(VehicleJobs).push(...steps);
        // No offers but those a check makes.
        world.resource(Contracts).nextLook = Infinity;
        world.resource(Trade).month = Infinity;
        const put_ = <C extends Contract>(contract: Partial<C>): C => {
            const state = world.resource(Contracts);
            const now = today(world);
            const made = { id: state.nextId++, state: "offered", until: now + 1, months: 3, by: Infinity, seen: false, delivered: 0, outcome: null, ended: 0, share: 0, paid: 0, ...contract } as unknown as C;
            state.list.push(made);
            return made;
        };
        const area = polygonArea(field.points);
        check({
            world,
            field,
            market,
            silo,
            to,
            offer: (kind, more = {}) => put_<FieldContract>({ kind, field: field.id, owner: 1, crop: field.crop ?? "oats", area, pay: 1000, ...sizeFor(kind, area)!, market: kind === "harvest" ? market : null, ...more }),
            order: (more = {}) => put_<CropContract>({ kind: "deliver", market, crop: "wheat", amount: 20_000, price: 2000, pay: 40_000, ...more }),
            money: () => world.resource(Money).balance,
            until(done, limit = 9000) {
                for (let seconds = 0; seconds < limit; seconds += 0.1) {
                    if (done()) return;
                    world.resource(Clock).elapsed += 0.1;
                    advanceVehicles(world, 0.1);
                    syncCover(world, map);
                    harvest();
                    advanceMarkets(world, 0.1);
                    contractsStep(world);
                }
                throw new Error(`still waiting: ${machines.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
            },
        });
    } finally {
        app.dispose();
    }
}

const cutters = () => [new CombineHarvester(), new GrainTruck()];
const ripe = ({ world, field }: Farm, crop: Crop = "wheat") => plant(world, field.id, crop, { ...standingRipe(crop, today(world)), spoils: today(world) + 2 });
/** Liters of grain on the farm's vehicles, for a contract or not. */
const onWheels = (world: World) => world.resource(Vehicles).list.reduce((sum, v) => sum + (v instanceof Harvester ? v.grain : (bedOf(v)?.load ?? 0)), 0);
const home = (world: World) => world.resource(Vehicles).list.every((v) => v.task === null);

test("work pays by the hectare, more for large machines and far fields, and part of it less a tenth", () => {
    expect(contractPay("harvest", 50_000, 0, 0)).toBe(9000);
    expect(contractPay("harvest", 50_000, 2, 0)).toBe(9000 * CONTRACT_SIZES[2]);
    expect(contractPay("harvest", 50_000, 0, 1000)).toBe(9400);
    expect([payFor({ pay: 1000 }, 1), payFor({ pay: 1000 }, 0.5), payFor({ pay: 1000 }, 0)]).toEqual([1000, 450, 0]);
});

test("the pay is worth a worker's time, and far less than what one's own field gives", () => {
    const works = ["harvest", "sow", "plough", "cultivate", "fertilize", "spray"] as const;
    for (const area of [35_000, 60_000, 90_000, 150_000])
        for (const work of works) {
            const machines = sizeFor(work, area);
            if (!machines) continue;
            const pay = contractPay(work, area, machines.size, 500);
            const months = monthsFor(work, area, machines.width);
            // A combine and a truck have a driver each.
            expect(pay).toBeGreaterThan(months * 2400 * (work === "harvest" ? 1.2 : 1));
            // Several dry days and then some to spare.
            expect((machines.months - months) * 30).toBeGreaterThan(7.9);
        }
    for (const area of [35_000, 90_000])
        for (const work of works) {
            const worst = Math.min(...(["wheat", "rye", "barley", "oats", "maize"] as const).map((crop) => CROP_TYPES[crop].yield * 0.8 * area * (CROP_TYPES[crop].price / 1000)));
            expect(contractPay(work, area, sizeFor(work, area)?.size ?? 0, 1000)).toBeLessThan(worst * 0.6);
        }
    expect(sizeFor("harvest", 35_000)!.size).toBe(0);
    expect(sizeFor("harvest", 120_000)!.size).toBeGreaterThan(0);
});

test("an offer can only be taken with the machines for it, and says what is lacking", async () => {
    await onFarm([], (farm) => {
        ripe(farm);
        const { world } = farm;
        const cut = farm.offer("harvest");
        expect(needsText(cut)).toBe("Combine of 5 m or more, and for the grain a grain truck, or a tractor or semi-truck with a grain trailer");
        expect(acceptProblem(world, cut)).toBe("You lack a combine of 5 m or more, and a grain truck, or a tractor or semi-truck with a grain trailer");
        expect(acceptContract(world, cut.id)).toBe(false);
        expect(lacks(world, farm.offer("fertilize"))).toEqual(["a fertilizer spreader or field sprayer of 12 m or more"]);
        expect(lacks(world, farm.order())).toEqual(["a grain truck, or a tractor or semi-truck with a grain trailer"]);
    });
    await onFarm([new SmallSeedDrill()], ({ world, offer }) => expect(lacks(world, offer("sow"))).toEqual(["a tractor strong enough for your seed drill 4 m"]));
    await onFarm([new SmallSeedDrill(), new UtilityTractor()], ({ world, offer }) => {
        expect(lacks(world, offer("sow"))).toEqual([]);
        expect(lacks(world, offer("sow", { width: 8 }))).toEqual(["a seed drill of 8 m or more"]);
    });
});

test("on a field in a contract only the work in it is allowed, and it stays the neighbour's", () =>
    onFarm([...cutters(), new TrackedTractor(), new SmallSeedDrill()], (farm) => {
        const { world, field, offer } = farm;
        ripe(farm);
        const refused = "It isn't your field";
        expect(harvestProblem(world, field.id)).toBe(refused);
        const contract = offer("harvest");
        // An offer alone allows nothing.
        expect(harvestProblem(world, field.id)).toBe(refused);
        expect(startProblem(world, contract)).toBe("Take the contract first");
        const worth = assets(world);
        expect(acceptContract(world, contract.id)).toBe(true);
        expect(harvestProblem(world, field.id)).toBeNull();
        expect(contract.by).toBeCloseTo(today(world) + contract.months, 6);
        expect(treatProblem(world, field.id, "herbicide")).toBe("That isn't in the contract");
        expect(irrigateProblem(world, field.id)).toBe("That isn't in the contract");
        expect(mowingProblem(world, field.id)).toBe("That isn't in the contract");
        expect(ownFields(world)).toEqual([]);
        expect(assets(world)).toEqual(worth);
        plant(world, field.id, null, null);
        expect(sowProblem(world, field.id, "oats")).toBe("That isn't in the contract");
        expect(tillProblem(world, field.id, "seedbed")).toBe("That isn't in the contract");
        contract.kind = "sow";
        contract.crop = "oats";
        expect(sowProblem(world, field.id, "barley")).toBe("That isn't in the contract");
        expect(sowProblem(world, field.id, "oats")).toBeNull();
        expect(mayWork(world, { id: 1, owner: 0 }, "mow")).toBe(true);
    }));

test("a neighbour leaves a field in a contract alone, and goes on with it when nobody takes the offer", () =>
    onFarm(cutters(), ({ world, field, offer, to }) => {
        plant(world, field.id, "wheat", sowing("wheat", today(world) - 5, 1));
        const contract = offer("harvest", { until: 40 });
        to(cutAt(field, field.growth!) + 0.1);
        expect(tend(world, field)).toBe(false);
        expect(field.crop).toBe("wheat");
        contract.until = today(world);
        contractsStep(world);
        expect(contractOn(world, field.id)).toBeNull();
        expect([field.crop, field.previous, field.soil]).toEqual([null, "wheat", "worked"]);
    }));

test("contracted grain goes to the market in the contract, mixes with nothing of the farm's and is not sold as such", () =>
    onFarm(cutters(), (farm) => {
        const { world, field, market, silo, until, money, offer } = farm;
        ripe(farm);
        const contract = offer("harvest");
        acceptContract(world, contract.id);
        const [combine, truck] = world.resource(Vehicles).list as [Harvester, GrainTruck];
        // Some of the farm's own wheat is still in the tank and has to go home first.
        combine.grain = 3000;
        const before = money();
        const { area } = contract;
        expect(startWork(world, contract)).toBe(true);
        expect(harvestProblem(world, field.id)).toBe("Already harvesting");
        until(() => contract.state === "ended");
        expect([contract.outcome, contract.paid]).toEqual(["done", 1000]);
        expect(money()).toBe(before + 1000);
        expect(world.resource(Contracts).news).toBe("Harvest 1.0 ha of wheat: done. Ashworth paid you €1,000");
        // The combine stands in it still: nobody works it until its tank is empty.
        expect(harvestStatus(world, field.id).state).toBe("waiting");
        expect(tend(world, field)).toBe(false);
        expect(mayWork(world, field, "bale")).toBe(false);
        until(() => home(world) && world.resource(Haul).jobs.length === 0 && silo.heap + market.heap === 0);
        expect(silo.grain).toBeCloseTo(53_000, 0);
        // Everything that stood there: a liter to each square meter, that the lanes come to within a few.
        expect(contract.delivered / area).toBeGreaterThan(0.97);
        expect(contract.delivered / area).toBeLessThan(1.03);
        expect(onWheels(world)).toBeLessThan(3);
        expect([combine.contract, truck.bed.contract]).toEqual([0, 0]);
        expect([market.trade.wheat.bought, market.trade.wheat.glut, market.settled]).toEqual([0, 0, 0]);
        expect(money()).toBe(before + 1000);
        // Now it is Ashworth's again.
        expect(tend(world, field)).toBe(true);
        expect([field.soil, field.straw, field.note, field.previous]).toEqual(["worked", null, "", "wheat"]);
    }), 30_000);

test("giving a harvest up pays for what is cut, brings the machines home, and loses none of the grain", () =>
    onFarm(cutters(), (farm) => {
        const { world, field, silo, until, money, offer } = farm;
        ripe(farm);
        const contract = offer("harvest");
        acceptContract(world, contract.id);
        const before = money();
        startWork(world, contract);
        until(() => harvestStatus(world, field.id).state === "harvesting" && (harvestStatus(world, field.id) as { progress: number }).progress > 0.4);
        const cut = contract.delivered + onWheels(world);
        expect(cut).toBeGreaterThan(3000);
        const { progress } = harvestStatus(world, field.id) as { progress: number };
        expect(giveUp(world, contract.id)).toBe(true);
        expect(contract.paid).toBe(Math.round(1000 * progress * 0.9));
        expect(money()).toBe(before + contract.paid);
        // The rest is done unseen, at once.
        expect([field.crop, field.previous, field.soil]).toEqual([null, "wheat", "worked"]);
        until(() => home(world) && world.resource(Haul).jobs.length === 0);
        // But for what it cut in its last step.
        expect(Math.abs(contract.delivered + onWheels(world) - cut)).toBeLessThan(10);
        expect([silo.grain, giveUp(world, contract.id)]).toEqual([50_000, false]);
    }), 30_000);

test("rain stops a combine on a neighbour's field too, and what isn't done by the last day is paid less a tenth", () =>
    onFarm(cutters(), (farm) => {
        const { world, field, until, offer } = farm;
        ripe(farm);
        const contract = offer("harvest");
        acceptContract(world, contract.id);
        startWork(world, contract);
        const combine = world.resource(Vehicles).list[0]!;
        until(() => combine.working);
        setWeather(world, "rain");
        until(() => combine.rainedOff && combine.speed === 0);
        contract.by = today(world) + 0.01;
        until(() => contract.state === "ended");
        expect(contract.outcome).toBe("late");
        expect(contract.share).toBeLessThan(0.5);
        expect(contract.paid).toBe(Math.round(1000 * contract.share * 0.9));
        until(() => home(world));
        expect(field.crop).toBeNull();
    }), 30_000);

test("a neighbour's field is sown, without any seed of the farm's", () =>
    onFarm([new TrackedTractor(), new SmallSeedDrill()], ({ world, field, until, offer, money }) => {
        const drill = world.resource(Vehicles).list[1] as SmallSeedDrill;
        drill.hold.put("oats-seed", 50);
        const contract = offer("sow");
        acceptContract(world, contract.id);
        const before = money();
        // There is no seed silo at all.
        expect(startProblem(world, contract)).toBeNull();
        expect(startWork(world, contract)).toBe(true);
        until(() => contract.state === "ended");
        expect([contract.outcome, field.crop, field.owner, field.growth!.weeds]).toEqual(["done", "oats", 1, 0]);
        expect(money()).toBe(before + 1000);
        until(() => home(world));
        expect(sowStatus(world, field.id).state).toBe("none");
        expect(tend(world, field)).toBe(false);
        expect(drill.hold.amount).toBe(50);
    }), 30_000);

test("stubble is worked, and a crop is fertilized and sprayed, with the neighbour's own supplies", async () => {
    await onFarm([new TrackedTractor(), new SmallCultivator()], ({ world, field, until, offer }) => {
        Object.assign(field, { crop: "wheat", growth: standingRipe("wheat", today(world)), soil: "stubble", bareSince: today(world) });
        const contract = offer("cultivate");
        acceptContract(world, contract.id);
        expect(waysFor(world, contract)).toEqual(["cultivator"]);
        expect(startWork(world, contract)).toBe(true);
        until(() => contract.state === "ended");
        expect([contract.outcome, field.soil, field.workedBy]).toEqual(["done", "worked", "cultivator"]);
    });
    await onFarm([new TrackedTractor(), new SmallSpreader(), new SmallSprayer(), new UtilityTractor()], ({ world, field, until, offer }) => {
        plant(world, field.id, "oats", { ...sowing("oats", today(world) - 0.8, 1, 0.8), drilled: false });
        const feed = offer("fertilize");
        acceptContract(world, feed.id);
        expect(waysFor(world, feed)).toEqual(["solid", "liquid"]);
        startWork(world, feed, "liquid");
        until(() => feed.state === "ended");
        expect([feed.outcome, field.fertilized]).toEqual(["done", "liquid"]);
        const spray = offer("spray");
        acceptContract(world, spray.id);
        expect(startWork(world, spray)).toBe(true);
        until(() => spray.state === "ended");
        expect([spray.outcome, field.growth!.sprayed !== null, field.fertilized]).toEqual(["done", true, "liquid"]);
    });
}, 30_000);

test("work that only waits, or is half done, is the neighbour's again when it is given up", () =>
    onFarm([new TrackedTractor(), new SmallSpreader()], ({ world, field, until, offer }) => {
        plant(world, field.id, "oats", { ...sowing("oats", today(world) - 0.8, 1), drilled: false });
        const contract = offer("fertilize");
        acceptContract(world, contract.id);
        startWork(world, contract);
        until(() => (treatProgress(world, field) ?? 0) > 0.3);
        giveUp(world, contract.id);
        expect(contract.share).toBeGreaterThan(0.29);
        expect([field.fertilized, field.crop, field.growth!.yield]).toEqual(["solid", "oats", 1.15]);
        until(() => home(world));
        // It didn't get it twice.
        expect(field.growth!.yield).toBeCloseTo(1.15, 9);
    }));

const treatProgress = (world: World, field: Field) => {
    const problem = treatProblem(world, field.id, "solid");
    const contract = contractOn(world, field.id);
    return contract && problem ? contractProgress(world, contract) : null;
};

test("what is kept for the animals holds back an order for all there is, but not a contract", () =>
    onFarm([new GrainTruck()], ({ world, market, silo, until, order }) => {
        world.resource(KeptGoods).push((_, good) => (good === "wheat" ? 50_000 : 0));
        // With nothing for sale the contract's card asks as well.
        expect(fetchProblem(world, market, "wheat", 20_000)).toBe("Waiting for more grain, or an empty truck or trailer");
        setSellOrder(world, market, "wheat", Infinity);
        expect(saleProblem(world, market, "wheat")).toBe("The wheat there is, is kept for your animals");
        haulStep(world, 0.1);
        expect(world.resource(Haul).jobs).toEqual([]);
        const contract = order();
        acceptContract(world, contract.id);
        until(() => contract.state === "ended");
        expect([contract.outcome, Math.round(silo.grain / 1000)]).toEqual(["done", 30]);
    }));

test("a market's contract is filled from the silo before what is for sale, at its own price, and doesn't press the price", () =>
    onFarm([new GrainTruck()], ({ world, market, silo, until, order, money }) => {
        const contract = order();
        setSellOrder(world, market, "wheat", Infinity);
        silo.grain = 20_500;
        acceptContract(world, contract.id);
        const before = money();
        until(() => contract.state === "ended");
        expect([contract.outcome, contract.paid]).toEqual(["done", 40_000]);
        expect(contract.delivered).toBeCloseTo(20_000, 0);
        // The rest is sold, once the contract has all it asks for.
        const sold = () => market.trade.wheat.bought;
        expect(sold()).toBeLessThan(1);
        expect(market.trade.wheat.glut).toBeLessThan(1e-4);
        expect(money()).toBeCloseTo(before + 40_000, -1);
        until(() => home(world) && market.heap === 0);
        expect(sold() + silo.grain + onWheels(world)).toBeCloseTo(500, 0);
    }), 30_000);

test("of a market's contract that runs out what came is paid less a tenth, and what is on the road stays the farm's", () =>
    onFarm([new GrainTruck()], ({ world, market, silo, until, order }) => {
        const contract = order({ amount: 40_000, pay: 80_000 });
        acceptContract(world, contract.id);
        const [truck] = world.resource(Vehicles).list as [GrainTruck];
        until(() => contract.delivered > 10_000 && truck.bed.load > 5000 && truck.task!.startsWith("Taking"));
        const { delivered } = contract;
        contract.by = today(world);
        until(() => contract.state === "ended");
        expect(contract.outcome).toBe("late");
        expect(contract.paid).toBe(Math.round((delivered / 1000) * 2000 * 0.9));
        until(() => home(world) && silo.heap === 0);
        expect(market.trade.wheat.bought).toBe(0);
        expect(silo.grain + delivered + truck.bed.load).toBeCloseTo(50_000, 0);
        expect(truck.bed.load).toBeLessThan(2);
    }), 30_000);

test("offers follow the season, come near the farm first, a handful at a time, and the same on the same map", async () => {
    const seen: string[] = [];
    for (let run = 0; run < 2; run++)
        await onFarm(cutters(), ({ world, field, to, market }) => {
            // More fields of Ashworth's, further and further off.
            for (let i = 1; i < 10; i++) createField(world, field.points.map(([x, z]) => [x + 130 * i, z] as Point2), { id: 4000 + i, owner: 1 });
            const { list } = world.resource(Fields);
            const all = [2.3, 3.1, 7.2].flatMap((month) => {
                to(month);
                world.resource(Contracts).list = [];
                for (const f of list) plant(world, f.id, null, null);
                if (month > 3) for (const f of list) plant(world, f.id, "barley", { ...sowing("barley", 2.4, 1), drilled: false });
                const offers = makeOffers(world);
                const fields = offers.filter((c): c is FieldContract => c.kind !== "deliver");
                expect(fields.length).toBeGreaterThan(0);
                expect(fields.length).toBeLessThanOrEqual(4);
                expect(new Set(fields.map((c) => c.kind))).toEqual(new Set(month < 3 ? ["sow"] : month < 4 ? ["spray", "fertilize"] : ["harvest"]));
                for (const c of fields) {
                    expect(c.until).toBeGreaterThan(today(world));
                    expect(c.pay).toBeGreaterThan(0);
                    if (c.kind === "spray") expect(list.find((f) => f.id === c.field)!.growth!.weeds).toBeGreaterThan(0);
                    if (c.kind === "harvest") expect(c.market).toBe(market);
                }
                // None twice, and no more than there is room for.
                expect(new Set(fields.map((c) => c.field)).size).toBe(fields.length);
                for (const crop of offers.filter((c): c is CropContract => c.kind === "deliver")) {
                    const usual = priceNow(world, crop.market.trade[crop.crop]);
                    expect(crop.price / usual).toBeGreaterThan(1.095);
                    expect(crop.price / usual).toBeLessThan(1.255);
                    expect(crop.amount).toBeLessThanOrEqual(60_000);
                }
                // The day's price is the market's own.
                return offers.map((c) => `${month} ${c.kind} ${"field" in c ? `${c.field} ${c.pay}` : `${c.crop} ${c.amount}`}`);
            });
            seen.push(all.join("; "));
        });
    expect(seen[0]).toBe(seen[1]!);
});

test("a neighbour may leave the stubble of a field they cut, and works it themselves when nobody wants it", () =>
    onFarm([new TrackedTractor(), new SmallCultivator()], ({ world, field, to }) => {
        plant(world, field.id, "wheat", { ...sowing("wheat", today(world) - 5, 1), drilled: false });
        to(cutAt(field, field.growth!) + 0.01);
        const state = world.resource(Contracts);
        state.leaveStubble = (_, f) => {
            const made = offerField(world);
            expect(made).toBeNull();
            for (let i = 0; i < 40 && !offerStubble(world, f); i++) world.resource(Clock).elapsed += MONTH / 4;
            return contractOn(world, f.id) !== null;
        };
        expect(tend(world, field)).toBe(true);
        expect([field.soil, field.previous]).toEqual(["stubble", "wheat"]);
        expect(["plough", "cultivate"]).toContain(contractOn(world, field.id)!.kind);
        expect(tend(world, field)).toBe(false);
        contractOn(world, field.id)!.until = 0;
        contractsStep(world);
        expect([field.crop, field.soil, field.previous]).toEqual([null, "worked", "wheat"]);
    }));

test("there are none in the sandbox, nor before the player has land, and a new map starts without", () =>
    onFarm(cutters(), (farm) => {
        const { world, offer } = farm;
        ripe(farm);
        const state = world.resource(Contracts);
        const land = world.resource(Land);
        state.nextLook = 0;
        land.enforced = false;
        world.resource(Intake).sandbox = true;
        contractsStep(world);
        expect([state.list, makeOffers(world)]).toEqual([[], []]);
        world.resource(Intake).sandbox = false;
        land.enforced = true;
        land.plots[0]!.owner = null;
        contractsStep(world);
        expect(state.list).toEqual([]);
        land.plots[0]!.owner = 0;
        contractsStep(world);
        expect(state.list.length).toBeGreaterThan(0);
        expect(state.news).toStartWith("Ashworth offers you a contract. Harvest 1.0 ha of wheat for €");
        state.list = [];
        const [combine, truck] = world.resource(Vehicles).list as [Harvester, GrainTruck];
        const { id } = offer("harvest");
        Object.assign(combine, { grain: 100, contract: id });
        Object.assign(truck.bed, { load: 100, contract: 0 });
        dropContracts(world);
        expect([state.list, state.news, combine.grain, truck.bed.load]).toEqual([[], "", 0, 100]);
    }));

test("a contract ends with the land it is on", () =>
    onFarm(cutters(), (farm) => {
        const { world, field, offer } = farm;
        ripe(farm);
        const contract = offer("harvest");
        acceptContract(world, contract.id);
        field.owner = 2;
        contractsStep(world);
        expect([contract.outcome, contract.paid, field.crop]).toEqual(["sold", 0, "wheat"]);
    }));
