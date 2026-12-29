import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { advanceMarkets, setSellOrder } from "../economy/market";
import { Money } from "../economy/money";
import type { Point2 } from "../fields/geometry";
import type { Good } from "../goods";
import { HayShelter, Market, type Parking, Silo, Storehouse, type Structure, type StructurePart, Structures, VehicleBarn } from "../structures";
import { Terrain } from "../terrain";
import { BoxSemiTrailer, FlatBaleTrailer, GrainTrailer, GrainTruck, LargeSemiTruck, LivestockTrailer, LongGrainSemiTrailer, MilkSemiTrailer, SmallSemiTruck, Tanker, TrackedTractor, type Vehicle, type VehiclePart, Vehicles } from "../vehicles";
import { haulStep } from ".";
import { haulBales } from "./bales";
import { comingTo, GoodsHaul, type GoodsRequest, GoodsRequests, haulGoods, requestProblem, sellProblem } from "./goods";
import { DockUsers } from "./trips";

/** A building that keeps some goods, and uses up `inputs` itself. */
class Works extends Storehouse {
    readonly kind = "shed" as const;
    readonly label = "Works";
    readonly width = 8;
    readonly depth = 8;
    readonly capacity: Partial<Record<Good, number>>;
    readonly inputs: readonly Good[];
    constructor(capacity: Partial<Record<Good, number>>, inputs: readonly Good[] = []) {
        super();
        this.capacity = capacity;
        this.inputs = inputs;
    }
    gives(good: Good): boolean {
        return !this.inputs.includes(good);
    }
    parts(): StructurePart[] {
        return [];
    }
}

class MilkTanker extends Tanker {
    readonly model = "Milk tanker";
    override readonly width = 2.5;
    override readonly length = 6;
    override readonly height = 3;
    readonly drawbar = [0, 0.49, 4] as [number, number, number];
    readonly axle = -1;
    readonly mass = 3000;
    readonly tank = 8000;
    override parts(): VehiclePart[] {
        return [];
    }
}

class Float extends LivestockTrailer {
    readonly model = "Livestock trailer";
    override readonly width = 2.5;
    override readonly length = 7;
    override readonly height = 3;
    readonly drawbar = [0, 0.49, 4.5] as [number, number, number];
    readonly axle = -1;
    readonly mass = 3000;
    readonly cargoCapacity = 8000;
    readonly spaces = { cattle: 10, pigs: 60, sheep: 50 };
    override parts(): VehiclePart[] {
        return [];
    }
}

interface Farm {
    world: World;
    wanted: GoodsRequest[];
    until(done: () => boolean, limit?: number): number;
    put<S extends Structure>(structure: S, at: Point2): S;
}

/** A yard with machines in their bays, and goods hauled by themselves. */
async function onFarm(machines: Vehicle[], check: (farm: Farm) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        let nextId = 1000;
        const put: Farm["put"] = (structure, at) => {
            Object.assign(structure, { id: nextId++, position: at, construction: null });
            world.resource(Structures).list.push(structure);
            return structure;
        };
        const barns: Parking[] = [];
        machines.forEach((vehicle, i) => {
            if (i % 2 === 0) barns.push(put(new VehicleBarn(), [-60 * (barns.length + 1), 0]));
            const barn = barns[barns.length - 1]!;
            const bay = (i % 2) * 2;
            vehicle.id = i + 1;
            vehicle.home = { parking: barn.id, bay };
            const { at, heading } = barn.bayPose(bay);
            vehicle.place(at, heading);
            world.resource(Vehicles).list.push(vehicle);
        });
        const wanted: GoodsRequest[] = [];
        world.resource(GoodsRequests).push(() => wanted);
        world.resource(DockUsers).push(() => world.resource(GoodsHaul).jobs);
        const step = () => {
            for (const vehicle of world.resource(Vehicles).list) vehicle.advance(0.1);
            haulStep(world, 0.1);
            haulBales(world, 0.1);
            haulGoods(world, 0.1);
        };
        step();
        check({
            world,
            wanted,
            put,
            until(done, limit = 3000) {
                for (let seconds = 0; seconds < limit; seconds += 0.1) {
                    if (done()) return seconds;
                    step();
                }
                throw new Error(`still waiting: ${machines.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
            },
        });
    } finally {
        app.dispose();
    }
}

const jobs = (world: World) => world.resource(GoodsHaul).jobs;

for (const [good, amount, carrier] of [
    ["cheese", 3000, () => new FlatBaleTrailer()],
    ["milk", 12_000, () => new MilkTanker()],
    ["pigs", 80, () => new Float()],
] as const)
    test(`a market that is asked to buy ${good} is brought it, and pays`, () => {
        const trailer = carrier();
        const tractor = new TrackedTractor();
        return onFarm([tractor, trailer], ({ world, put, until }) => {
            const store = put(new Works({ [good]: 20_000 }), [40, 0]);
            const market = put(new Market(), [140, 0]);
            market.public = true;
            store.putIn(good, amount);
            expect(sellProblem(world, market, good)).toBeNull();
            setSellOrder(world, market, good, Infinity);
            until(() => jobs(world).length > 0);
            expect(comingTo(world, market, good)).toBeGreaterThan(0);
            until(() => store.stockOf(good) === 0 && jobs(world).length === 0, 6000);
            expect(market.trade[good].unpaid).toBeCloseTo(amount, 6);
            expect([tractor.task, trailer.task, trailer.tractor]).toEqual([null, null, null]);
            const before = world.resource(Money).balance;
            advanceMarkets(world, 0.1);
            expect(world.resource(Money).balance).toBeGreaterThan(before);
            expect(sellProblem(world, market, good)).toBe(`There is no ${good} in store`);
        });
    });

test("hay is sold from a shelter by the bale, apart from the straw beside it, and brought to a store that asks", () =>
    onFarm([new TrackedTractor(), new FlatBaleTrailer()], ({ world, wanted, put, until }) => {
        const shelter = put(new HayShelter(), [40, 0]);
        const market = put(new Market(), [140, 0]);
        setSellOrder(world, market, "hay", Infinity);
        shelter.putIn("straw", 5000);
        expect(sellProblem(world, market, "hay")).toBe("There are no hay bales in the hay shelter");
        shelter.putIn("hay", 9000);
        until(() => comingTo(world, market, "hay") > 0);
        expect(comingTo(world, market, "straw")).toBe(0);
        until(() => shelter.hay === 0 && comingTo(world, market, "hay") === 0, 6000);
        expect([market.trade.hay.unpaid, market.trade.straw.unpaid, shelter.straw]).toEqual([9000, 0, 5000]);
        setSellOrder(world, market, "hay", 0);
        const barn = put(new Works({ hay: 5000 }, ["hay"]), [120, 60]);
        shelter.putIn("hay", 4000);
        wanted.push({ good: "hay", to: barn, amount: 4000 });
        until(() => barn.stockOf("hay") >= 4000, 6000);
        expect(shelter.straw).toBe(5000);
    }));

test("semi-trucks take milk to a store that asks and flour to a market, and put their trailers back", () => {
    const [small, large, milk, box] = [new SmallSemiTruck(), new LargeSemiTruck(), new MilkSemiTrailer(), new BoxSemiTrailer()];
    return onFarm([small, large, milk, box], ({ world, wanted, put, until }) => {
        const farm = put(new Works({ milk: 30_000, flour: 30_000 }), [40, 0]);
        farm.putIn("milk", 20_000);
        farm.putIn("flour", 30_000);
        const dairy = put(new Works({ milk: 40_000 }, ["milk"]), [140, 60]);
        const market = put(new Market(), [140, 0]);
        const asked: GoodsRequest = { good: "milk", to: dairy, amount: 20_000 };
        wanted.push(asked);
        setSellOrder(world, market, "flour", Infinity);
        // There is one driver, so it is one after the other.
        until(() => {
            Object.assign(asked, { amount: 20_000 - dairy.stockOf("milk") });
            return farm.stockOf("milk") + farm.stockOf("flour") === 0 && jobs(world).length === 0;
        }, 6000);
        expect(dairy.stockOf("milk")).toBeCloseTo(20_000, 3);
        expect(market.trade.flour.unpaid).toBeCloseTo(30_000, 3);
        expect([small, large, milk, box].map((v) => v.task)).toEqual([null, null, null, null]);
        expect([milk.tractor, box.tractor]).toEqual([null, null]);
    });
});

test("an order ends when it is filled, and the rest stays in store", () =>
    onFarm([new TrackedTractor(), new FlatBaleTrailer()], ({ world, put, until }) => {
        const store = put(new Works({ flour: 20_000 }), [40, 0]);
        const market = put(new Market(), [140, 0]);
        store.putIn("flour", 5000);
        setSellOrder(world, market, "flour", 2000);
        until(() => market.trade.flour.order === null && jobs(world).length === 0);
        expect([market.trade.flour.unpaid, store.stockOf("flour")]).toEqual([2000, 3000].map((n) => expect.closeTo(n, 3)));
    }));

test("a store that asks is served from another by a truck, grain out of a silo as well, the most pressing first", () =>
    onFarm([new GrainTruck()], ({ world, wanted, put, until }) => {
        const silo = put(new Silo(), [40, 0]);
        silo.putIn("wheat", 100_000);
        const heap = put(new Works({ manure: 50_000 }), [40, 60]);
        heap.putIn("manure", 10_000);
        const mill = put(new Works({ wheat: 40_000, flour: 5000 }, ["wheat"]), [120, 0]);
        const field = put(new Works({ manure: 30_000 }, ["manure"]), [120, 60]);
        const asked = () => {
            wanted.length = 0;
            wanted.push({ good: "manure", to: field, amount: 6000 - field.stockOf("manure") }, { good: "wheat", to: mill, amount: 40_000 - mill.stockOf("wheat"), priority: 1 });
            return false;
        };
        asked();
        until(() => asked() || mill.stockOf("wheat") > 0);
        expect(field.stockOf("manure")).toBe(0);
        until(() => asked() || (mill.stockOf("wheat") > 39_000 && field.stockOf("manure") > 5990 && jobs(world).length === 0), 6000);
        // What came is what went, and nothing is fetched from where it is used up.
        expect(silo.grain + mill.stockOf("wheat")).toBeCloseTo(100_000, 3);
        expect(heap.stockOf("manure") + field.stockOf("manure")).toBeCloseTo(10_000, 3);
        wanted.push({ good: "wheat", to: silo, amount: 5000 });
        expect(requestProblem(world, wanted.at(-1)!)).toBe("There is no wheat in store");
    }));

test("parked haulers don't each look through the silos while there is nothing to sell, and set out once there is", async () => {
    const looks: number[] = [];
    for (const count of [2, 12])
        await onFarm(Array.from({ length: count }, () => new GrainTruck()), ({ world, put, until }) => {
            const silo = put(new Silo(), [40, 0]);
            const market = put(new Market(), [140, 0]);
            for (const crop of ["wheat", "barley"] as const) setSellOrder(world, market, crop, Infinity);
            // Less than is worth a trip.
            silo.putIn("wheat", 500);
            let asked = 0;
            const { holds } = Object.getOwnPropertyDescriptors(Silo.prototype);
            Object.defineProperty(silo, "holds", { configurable: true, get: () => (asked++, holds.get!.call(silo)) });
            let steps = 0;
            until(() => ++steps > 100);
            looks.push(asked);
            expect(world.resource(Vehicles).list.every((v) => v.task === null)).toBe(true);
            silo.putIn("wheat", 60_000);
            until(() => comingTo(world, market, "wheat") > 0, 2);
            until(() => market.trade.wheat.unpaid > 0);
        });
    expect(looks[0]).toBeGreaterThan(0);
    expect(looks[1]).toBe(looks[0]!);
});

test("two haulers don't come for the same load", () =>
    onFarm([new GrainTruck(), new GrainTruck()], ({ world, wanted, put, until }) => {
        const heap = put(new Works({ manure: 50_000 }), [40, 0]);
        heap.putIn("manure", 9000);
        const field = put(new Works({ manure: 9000 }, ["manure"]), [140, 0]);
        wanted.push({ good: "manure", to: field, amount: 9000 });
        world.resource(Structures).version++;
        until(() => jobs(world).length > 0);
        expect(jobs(world)).toHaveLength(1);
        until(() => field.stockOf("manure") > 0);
        expect(jobs(world)).toHaveLength(1);
    }));

test("it is said what is missing", () =>
    onFarm([], ({ world, put }) => {
        const market = put(new Market(), [140, 0]);
        const { list } = world.resource(Vehicles);
        const text = (good: "milk" | "cloth" | "sheep") => {
            setSellOrder(world, market, good, 5000);
            return sellProblem(world, market, good);
        };
        expect([text("milk"), text("cloth"), text("sheep")]).toEqual(["Buy a tanker to haul the milk", "Buy a bale trailer or box semi-trailer to haul the cloth", "Buy a livestock trailer to haul the sheep"]);
        list.push(new MilkTanker());
        expect(text("milk")).toBe("Buy a tractor to pull the tanker");
        list.push(new TrackedTractor());
        expect(text("milk")).toBe("There is no milk in store");
        const dairy = put(new Works({ milk: 9000 }), [40, 0]);
        dairy.putIn("milk", 100);
        expect(text("milk")).toBe("Waiting for a free vehicle");
        for (const [i, vehicle] of list.entries()) vehicle.home = { parking: put(new VehicleBarn(), [-60 * (i + 1), 0]).id, bay: 0 };
        expect(text("milk")).toBe("Waiting for more milk: there is only 100 L");
        dairy.putIn("milk", 9000);
        expect(text("milk")).toBeNull();
    }));

test("what a semi-trailer lacks is a semi-truck strong enough, not a tractor", () =>
    onFarm([new TrackedTractor(), new BoxSemiTrailer(), new LongGrainSemiTrailer()], ({ world, put }) => {
        const market = put(new Market(), [140, 0]);
        put(new Works({ flour: 9000 }), [40, 0]).putIn("flour", 9000);
        put(new Silo(), [40, 60]).putIn("wheat", 60_000);
        const { list } = world.resource(Vehicles);
        const text = (good: "flour" | "wheat") => {
            setSellOrder(world, market, good, 5000);
            return sellProblem(world, market, good);
        };
        expect([text("flour"), text("wheat")]).toEqual(["Buy a semi-truck to pull the box semi-trailer", "Buy a semi-truck to pull the grain trailer"]);
        list.push(new SmallSemiTruck());
        expect(text("wheat")).toBe("Buy a larger semi-truck to pull the grain trailer");
        list.push(new LargeSemiTruck());
        expect(text("wheat")).not.toContain("Buy");
    }));

test("a store that is pulled down on the way sends the load elsewhere, or home until there is room again", () =>
    onFarm([new TrackedTractor(), new FlatBaleTrailer()], ({ world, wanted, put, until }) => {
        const structures = world.resource(Structures);
        const store = put(new Works({ wool: 20_000 }), [40, 0]);
        store.putIn("wool", 2000);
        const mill = put(new Works({ wool: 5000 }, ["wool"]), [140, 0]);
        wanted.push({ good: "wool", to: mill, amount: 2000 });
        until(() => jobs(world)[0]?.stage === "delivering");
        structures.list = structures.list.filter((s) => s !== mill && s !== store);
        const { cargo } = jobs(world)[0]!;
        until(() => jobs(world).length === 0);
        expect(cargo.amount).toBeCloseTo(2000, 3);
        const other = put(new Works({ wool: 5000 }), [140, 60]);
        until(() => other.stockOf("wool") > 0 && jobs(world).length === 0);
        expect(other.stockOf("wool")).toBeCloseTo(2000, 3);
    }));

test("a new map puts everyone in their bays with nothing on", () =>
    onFarm([new TrackedTractor(), new GrainTrailer()], ({ world, wanted, put, until }) => {
        const heap = put(new Works({ manure: 50_000 }), [40, 0]);
        heap.putIn("manure", 40_000);
        wanted.push({ good: "manure", to: put(new Works({ manure: 9000 }, ["manure"]), [140, 0]), amount: 9000 });
        until(() => jobs(world)[0]?.stage === "delivering");
        const { vehicle, cargo } = jobs(world)[0]!;
        wanted.length = 0;
        world.resource(Terrain).version++;
        until(() => jobs(world).length === 0, 1);
        expect([vehicle.task, cargo.amount]).toEqual([null, 0]);
    }));

test("a bale trailer takes bales or pallets, not both", () => {
    const trailer = new FlatBaleTrailer();
    trailer.freight.put("flour", 1000);
    expect([trailer.roomFor("medium"), trailer.freight.roomFor("wool"), trailer.freight.roomFor("flour")]).toEqual([0, 0, trailer.cargoCapacity - 1000]);
    expect(trailer.palletPoses().length).toBeGreaterThan(0);
    trailer.freight.take(1000);
    trailer.count = 2;
    expect(trailer.freight.put("flour", 1000)).toBe(0);
});
