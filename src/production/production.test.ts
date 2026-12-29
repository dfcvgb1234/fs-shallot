import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { DAYS_PER_MONTH, MONTH } from "../economy/clock";
import { advanceMarkets, setSellOrder } from "../economy/market";
import { Money } from "../economy/money";
import { assets, goodsValue } from "../economy/net-worth";
import { STRUCTURE_PRICES } from "../economy/prices";
import type { Point2 } from "../fields/geometry";
import { type Good, GOODS, lotOf, seedOf, worthOf } from "../goods";
import { haulStep } from "../haul";
import { comingTo, GoodsHaul, GoodsRequests, haulGoods } from "../haul/goods";
import { DockUsers } from "../haul/trips";
import { Intake } from "../planning/intake";
import { Market, type Parking, Silo, Storehouse, type Structure, type StructurePart, Structures, VehicleBarn } from "../structures";
import { FlatBaleTrailer, GrainTruck, TrackedTractor, type Vehicle, Vehicles } from "../vehicles";
import {
    bring, bringProblem, Butcher, Dairy, fillInputs, gainOf, GrainMill, monthlyGain, type Production, productionBill, productionRequests, PRODUCTIONS, produce,
    RECIPES, SeedPlant, setSupplied, setSwitched, setTakes, shownInputs, shownOutputs, Spinnery, standstill, statusText, stopBringing, supplyProblem,
} from ".";

/** Stands in for the stores and barns that others build. */
class Keep extends Storehouse {
    readonly kind = "shed" as const;
    readonly label = "Keep";
    readonly width = 8;
    readonly depth = 8;
    readonly capacity: Partial<Record<Good, number>>;
    constructor(capacity: Partial<Record<Good, number>>) {
        super();
        this.capacity = capacity;
    }
    parts(): StructurePart[] {
        return [];
    }
}

interface Farm {
    world: World;
    put<S extends Structure>(structure: S, at?: Point2): S;
    until(done: () => boolean, limit?: number): void;
}

/** A yard with machines in their bays, where productions work and goods are hauled. */
async function onFarm(machines: Vehicle[], check: (farm: Farm) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        let nextId = 1000;
        const put: Farm["put"] = (structure, at = [0, 200]) => {
            Object.assign(structure, { id: nextId++, position: at, construction: null });
            world.resource(Structures).list.push(structure);
            return structure;
        };
        const barns: Parking[] = [];
        machines.forEach((vehicle, i) => {
            if (i % 2 === 0) barns.push(put(new VehicleBarn(), [-60 * (barns.length + 1), 0]));
            const barn = barns.at(-1)!;
            const bay = (i % 2) * 2;
            Object.assign(vehicle, { id: i + 1, home: { parking: barn.id, bay } });
            const { at, heading } = barn.bayPose(bay);
            vehicle.place(at, heading);
            world.resource(Vehicles).list.push(vehicle);
        });
        world.resource(GoodsRequests).push(productionRequests);
        world.resource(DockUsers).push(() => world.resource(GoodsHaul).jobs);
        const step = () => {
            for (const vehicle of world.resource(Vehicles).list) vehicle.advance(0.1);
            haulStep(world, 0.1);
            haulGoods(world, 0.1);
            produce(world, 0.1);
        };
        check({
            world,
            put,
            until(done, limit = 4000) {
                for (let seconds = 0; seconds < limit; seconds += 0.1) {
                    if (done()) return;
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
const money = (world: World) => world.resource(Money).balance;

for (const Type of PRODUCTIONS) {
    const { kind } = new Type();
    const make = (): Production => new Type();
    test(`${kind}: what goes in comes out by its recipe, however the time is cut up`, () => {
        const { rate, makes } = RECIPES[kind];
        const run = (steps: readonly number[]) => {
            const production = make();
            // All it takes, some more than others; a seed plant is given each in turn.
            for (const [i, { good }] of makes.entries()) production.stock[good] = Math.round(production.capacityOf(good) / (i + 2));
            const before = makes.map(({ good }) => production.left(good));
            let worked = 0;
            for (const months of steps) worked += production.work(months);
            for (const [i, { good, out }] of makes.entries()) {
                const used = before[i]! - production.left(good);
                expect(used).toBeGreaterThan(0);
                if (kind !== "grain-mill") expect(production.stockOf(out)).toBeCloseTo(used * makes[i]!.yields, 6);
                if (GOODS[good].unit === "head") expect(production.stockOf(good) % 1).toBe(0);
            }
            const made = makes.reduce((sum, { good, yields }, i) => sum + (before[i]! - production.left(good)) * yields, 0);
            expect([...new Set(makes.map(({ out }) => out))].reduce((sum, out) => sum + production.stockOf(out), 0)).toBeCloseTo(made, 5);
            expect(makes.reduce((sum, { good }, i) => sum + before[i]! - production.left(good), 0)).toBeCloseTo(worked * rate, 5);
            return [worked, ...makes.flatMap(({ good, out }) => [production.left(good), production.stockOf(out)])];
        };
        const whole = run([0.4]);
        for (const parts of [Array(4).fill(0.1), Array(1237).fill(0.4 / 1237), [0.35, 0.001, 0.049]]) for (const [i, value] of run(parts).entries()) expect(value).toBeCloseTo(whole[i]!, 4);
    });

    test(`${kind}: it stops when its room is full and when nothing is left, and loses nothing`, () => {
        const production = make();
        const { good, out, yields } = production.recipe.makes[0]!;
        const all = production.capacityOf(good);
        const room = all * yields * 0.6;
        production.stock[good] = all;
        production.stock[out] = production.capacityOf(out) - room;
        expect(production.work(1000)).toBeCloseTo((all * 0.6) / production.recipe.rate, 6);
        expect(production.stockOf(out)).toBeCloseTo(production.capacityOf(out), 5);
        expect(production.left(good)).toBeCloseTo(all * 0.4, 4);
        expect(production.work(1)).toBeCloseTo(0, 9);
        production.takeOut(out, Infinity);
        expect(production.work(1000)).toBeCloseTo((all * 0.4) / production.recipe.rate, 6);
        expect(production.left(good)).toBeCloseTo(0, 6);
        expect(production.stockOf(out)).toBeCloseTo(all * yields - room, 4);
    });
}

test("animals are taken out of the pen whole", () => {
    const butcher = new Butcher();
    butcher.putIn("pigs", 3);
    butcher.work(0.5 / 60);
    expect([butcher.stockOf("pigs"), butcher.spaceFor("pigs")]).toEqual([2, 58]);
    expect(butcher.left("pigs")).toBeCloseTo(2.5, 9);
    expect(butcher.stockOf("meat")).toBeCloseTo(37.5, 6);
    butcher.work(0.5 / 60);
    expect([butcher.stockOf("pigs"), butcher.stockOf("meat")]).toEqual([2, expect.closeTo(75, 6)]);
});

test("every product is clearly worth more than what it is made of, and pays the building back in a few years on a middling farm", () =>
    onFarm([], ({ world, put }) => {
        for (const Type of PRODUCTIONS) {
            const { recipe, kind } = new Type();
            for (const making of recipe.makes) {
                const each = gainOf(making) - recipe.cost / recipe.rate;
                expect(each / (GOODS[making.good].price / lotOf(making.good))).toBeGreaterThan(0.3);
                // Seed costs something to make, but clearly less than to buy.
                if (kind !== "seed-plant") continue;
                const cost = ((GOODS[making.good].price / 1000 + recipe.cost / recipe.rate) / making.yields) * 1000;
                expect(cost).toBeGreaterThan(GOODS[making.good].price);
                expect(cost).toBeLessThan(GOODS[making.out].price * 0.6);
            }
        }
        // 20 ha at 7,500 L, sold month by month at one market whose price falls for it: as wheat, and as flour.
        const year = (good: "wheat" | "flour", amount: number) => {
            const market = put(new Market());
            const trade = market.trade[good];
            trade.base = GOODS[good].price;
            const before = money(world);
            for (let month = 0; month < 12; month++) {
                trade.unpaid = amount / 12;
                advanceMarkets(world, MONTH);
            }
            return money(world) - before;
        };
        const { rate, cost, makes } = RECIPES["grain-mill"];
        const more = year("flour", 150_000 * makes[0]!.yields) - year("wheat", 150_000) - (cost * 150_000) / rate;
        const years = STRUCTURE_PRICES["grain-mill"].cost / more;
        expect(years).toBeGreaterThan(1.5);
        expect(years).toBeLessThan(5);
        // Seed for 20 ha is 4,000 L.
        const seed = 4 * GOODS["wheat-seed"].price - (4 / 0.9) * (1500 + (RECIPES["seed-plant"].cost / RECIPES["seed-plant"].rate) * 1000);
        expect(STRUCTURE_PRICES["seed-plant"].cost / seed).toBeLessThan(6);
    }));

test("a month is paid for by the time it works, and it says why it stands still", () =>
    onFarm([], ({ world, put }) => {
        const mill = put(new GrainMill());
        const start = money(world);
        const after = (seconds: number) => {
            produce(world, seconds);
            return start - money(world);
        };
        expect([standstill(world, mill), statusText(world, mill), after(MONTH)]).toEqual(["no-input", "Out of wheat, rye or oats", 0]);
        mill.putIn("wheat", 25_000);
        expect([standstill(world, mill), statusText(world, mill), productionBill(world)]).toEqual([null, "Making flour", 2500]);
        expect(after(MONTH / 2)).toBeCloseTo(1250, 6);
        // It is out of wheat halfway through the next stretch, and costs nothing from then on.
        expect(after(MONTH)).toBeCloseTo(2500, 6);
        expect(mill.stockOf("flour")).toBeCloseTo(15_000, 6);
        mill.putIn("wheat", 40_000);
        expect(after(MONTH)).toBeCloseTo(2500 + (5000 / 0.6 / 25_000) * 2500, 4);
        expect([standstill(world, mill), statusText(world, mill), productionBill(world)]).toEqual(["full", "Full of flour: have a market buy it", 0]);
        const market = put(new Market());
        setSellOrder(world, market, "flour", 1000);
        expect(statusText(world, mill)).toBe("Full of flour: Buy a bale trailer or box semi-trailer to haul the flour");
        mill.takeOut("flour", 20_000);
        setSwitched(world, mill, false);
        const spent = start - money(world);
        expect([standstill(world, mill), statusText(world, mill), after(MONTH)]).toEqual(["off", "Switched off", spent]);
        expect(mill.stockOf("flour")).toBe(0);
    }));

test("without money it waits, keeps what it has, and goes on when there is some", () =>
    onFarm([], ({ world, put }) => {
        const dairy = put(new Dairy());
        dairy.putIn("milk", 20_000);
        const { cost } = RECIPES.dairy;
        world.resource(Money).balance = cost / 4;
        produce(world, MONTH);
        // It keeps a day's cost at hand, so it doesn't stop and start all the time.
        const worked = 1 / 4 - 1 / DAYS_PER_MONTH;
        expect(money(world)).toBeCloseTo(cost / DAYS_PER_MONTH, 4);
        expect(dairy.stockOf("milk")).toBeCloseTo(20_000 * (1 - worked), 3);
        expect(dairy.stockOf("cheese")).toBeCloseTo(2000 * worked, 3);
        expect([standstill(world, dairy), productionBill(world)]).toEqual(["no-money", 0]);
        expect(statusText(world, dairy)).toBe("No money to run it: it goes on when there is some");
        world.resource(Money).balance = 10_000;
        expect(standstill(world, dairy)).toBeNull();
    }));

test("the sandbox runs it for free, but it still needs something to work up; a building site does nothing", () =>
    onFarm([], ({ world, put }) => {
        world.resource(Intake).sandbox = true;
        world.resource(Money).balance = 0;
        const mill = put(new Spinnery());
        expect(standstill(world, mill)).toBe("no-input");
        mill.putIn("wool", 500);
        const site = put(new Spinnery());
        Object.assign(site, { construction: 0.5 }).putIn("wool", 500);
        produce(world, MONTH);
        expect([money(world), mill.stockOf("cloth"), productionBill(world), site.stockOf("cloth")]).toEqual([0, expect.closeTo(300, 6), 0, 0]);
    }));

test("what one month earns follows what is in it, or what it is brought", () =>
    onFarm([], ({ world, put }) => {
        const mill = put(new GrainMill());
        const of = (yields: number, price: number) => 25 * (yields * 3600 - price) - 2500;
        expect(monthlyGain(world, mill)).toBeCloseTo(of(0.6, 1500), 4);
        setSupplied(world, mill, "wheat", false);
        expect(monthlyGain(world, mill)).toBeCloseTo(of(0.5, 1250), 4);
        mill.putIn("oats", 1000);
        expect(monthlyGain(world, mill)).toBeCloseTo(of(0.42, 1050), 4);
        mill.putIn("wheat", 1000);
        expect(monthlyGain(world, mill)).toBeCloseTo((of(0.42, 1050) + of(0.6, 1500)) / 2, 4);
    }));

test("buildings, and the stock in them, count toward what the farm is worth", () =>
    onFarm([], ({ world, put }) => {
        const mill = put(new GrainMill());
        const [before, value] = [assets(world), goodsValue(world, mill)];
        expect([before.buildings, value]).toEqual([STRUCTURE_PRICES["grain-mill"].cost * 0.7, 0]);
        mill.putIn("wheat", 10_000);
        mill.putIn("flour", 1000);
        expect(assets(world).goods).toBeCloseTo((worthOf("wheat", 10_000) + 3600) * 0.8, 6);
    }));

test("a truck keeps a mill supplied from the silo, and nothing is lost on the way to flour", () =>
    onFarm([new GrainTruck()], ({ world, put, until }) => {
        const silo = put(new Silo(), [40, 0]);
        silo.putIn("wheat", 100_000);
        const mill = put(new GrainMill(), [140, 0]);
        until(() => comingTo(world, mill, "wheat") > 0);
        expect(jobs(world)).toHaveLength(1);
        expect([statusText(world, mill), supplyProblem(world, mill)]).toEqual(["Out of wheat, rye or oats", null]);
        until(() => mill.stockOf("wheat") > 30_000 && jobs(world).length === 0);
        const made = mill.stockOf("flour");
        expect(made).toBeGreaterThan(100);
        expect(silo.grain + mill.left("wheat") + made / 0.6).toBeCloseTo(100_000, 2);
        // It isn't topped up for every sack that is milled.
        const { grain } = silo;
        until(() => mill.stockOf("wheat") < 30_500);
        expect([silo.grain, jobs(world).length]).toEqual([grain, 0]);
        until(() => jobs(world).length > 0, 200);
    }));

test("a production that is switched off, or an input that isn't kept supplied, is only brought what is asked for", () =>
    onFarm([new GrainTruck()], ({ world, put, until }) => {
        const silo = put(new Silo(), [40, 0]);
        silo.putIn("rye", 30_000);
        const mill = put(new GrainMill(), [140, 0]);
        setSwitched(world, mill, false);
        expect([productionRequests(world), supplyProblem(world, mill)]).toEqual([[], null]);
        setSwitched(world, mill, true);
        expect(productionRequests(world)).toHaveLength(1);
        setSupplied(world, mill, "rye", false);
        expect(productionRequests(world)).toEqual([]);
        expect(supplyProblem(world, mill)).toBe("There is no wheat or oats in store");
        for (const good of ["wheat", "oats"] as const) setSupplied(world, mill, good, false);
        expect(supplyProblem(world, mill)).toStartWith("Nothing is brought by itself");

        expect([bringProblem(world, mill, "wheat"), bring(world, mill, "wheat")]).toEqual(["There is no wheat in store", false]);
        expect(bring(world, mill, "rye")).toBe(true);
        until(() => mill.stockOf("rye") > 1000);
        // Called off, the load on the road still comes, and no other.
        stopBringing(world, mill, "rye");
        until(() => jobs(world).length === 0);
        expect(silo.grain).toBeGreaterThan(10_000);
        expect(bring(world, mill, "rye")).toBe(true);
        until(() => silo.grain === 0 && jobs(world).length === 0);
        // All there was is there, so nobody waits for more.
        until(() => mill.asked.rye === undefined, 1);
        silo.putIn("rye", 20_000);
        expect(productionRequests(world)).toEqual([]);
        expect(mill.left("rye") + mill.stockOf("flour") / 0.5).toBeCloseTo(30_000, 2);
    }));

test("grain that a market is to buy an amount of is left for it, and what is made is not brought back in", () =>
    onFarm([], ({ world, put }) => {
        const silo = put(new Silo(), [40, 0]);
        silo.putIn("wheat", 30_000);
        const market = put(new Market(), [200, 0]);
        const mill = put(new GrainMill(), [140, 0]);
        const wants = () => productionRequests(world).find((r) => r.good === "wheat")?.amount ?? 0;
        expect(wants()).toBe(30_000);
        setSellOrder(world, market, "wheat", 20_000);
        expect(wants()).toBe(10_000);
        setSellOrder(world, market, "wheat", 29_500);
        expect(wants()).toBe(0);
        for (const good of ["rye", "oats"] as const) setSupplied(world, mill, good, false);
        expect(supplyProblem(world, mill)).toBe("The wheat in store is kept for a market's order");
        // By hand it goes before the market.
        world.resource(Vehicles).list.push(new GrainTruck());
        expect(bring(world, mill, "wheat")).toBe(true);
        expect(wants()).toBe(40_000);
        stopBringing(world, mill, "wheat");
        // One that sells all there is shares it.
        setSellOrder(world, market, "wheat", Infinity);
        expect(wants()).toBe(30_000);
        expect(mill.gives("wheat")).toBe(false);
        expect(mill.gives("flour")).toBe(true);
    }));

test("a seed plant takes the grain it is set to, works up what is left of another, and its seed goes to a store for seed", () =>
    onFarm([new GrainTruck()], ({ world, put, until }) => {
        const rye = put(new Silo(), [40, 0]);
        rye.putIn("rye", 5000);
        const wheat = put(new Silo(), [40, 60]);
        wheat.putIn("wheat", 50_000);
        const plant = put(new SeedPlant(), [140, 0]);
        setTakes(world, plant, "rye");
        until(() => plant.stockOf("rye") > 4000 && jobs(world).length === 0);
        setTakes(world, plant, "wheat");
        expect([plant.spaceFor("rye"), shownInputs(plant), shownOutputs(plant)]).toEqual([0, ["wheat", "rye"], [seedOf("wheat"), seedOf("rye")]]);
        const seeds = ["rye-seed", "wheat-seed"] as const;
        // Nowhere to take it: it waits, in the plant.
        until(() => plant.stockOf("wheat-seed") + plant.stockOf("rye-seed") > 1500 && jobs(world).length === 0);
        // Neither the plant itself nor another one is a place to keep it.
        put(new SeedPlant(), [140, 80]).on = false;
        expect(productionRequests(world).filter((r) => r.good.endsWith("-seed"))).toEqual([]);
        const store = put(new Keep({ "wheat-seed": 20_000, "rye-seed": 20_000 }), [240, 0]);
        setSupplied(world, plant, "wheat", false);
        until(() => plant.left("rye") + plant.left("wheat") < 1e-6 && seeds.every((seed) => plant.stockOf(seed) < 1) && jobs(world).length === 0, 8000);
        expect(store.stockOf("rye-seed")).toBeCloseTo((5000 - rye.grain) * 0.9, -0.5);
        expect(store.stockOf("wheat-seed")).toBeCloseTo((50_000 - wheat.grain) * 0.9, -0.5);
        expect(statusText(world, plant)).toBe("Out of wheat");
    }));

test("a plant full of seed says that it has nowhere to go", () =>
    onFarm([], ({ world, put }) => {
        const plant = put(new SeedPlant());
        plant.stock["wheat-seed"] = plant.capacityOf("wheat-seed");
        plant.putIn("wheat", 100);
        expect(statusText(world, plant)).toBe("Full of wheat seed: there is no store with room for it");
        put(new Keep({ "wheat-seed": 5000 }), [40, 0]);
        expect(statusText(world, plant)).toBe("Full of wheat seed: Buy a grain truck, or a grain trailer, to haul the wheat seed");
    }));

test("wool, milk and pigs are asked for from whatever store gives them", () =>
    onFarm([new TrackedTractor(), new FlatBaleTrailer()], ({ world, put, until }) => {
        const barn = put(new Keep({ wool: 5000, milk: 9000, pigs: 80 }), [40, 0]);
        barn.putIn("wool", 2000);
        barn.putIn("milk", 9000);
        barn.putIn("pigs", 30.4);
        const spinnery = put(new Spinnery(), [140, 0]);
        put(new Dairy(), [140, 80]);
        put(new Butcher(), [140, 160]);
        expect(productionRequests(world).map(({ good }) => good)).toEqual(["wool", "milk", "pigs"]);
        until(() => spinnery.stockOf("cloth") > 1 && jobs(world).length === 0);
        expect(barn.stockOf("wool") + spinnery.left("wool") + spinnery.stockOf("cloth") / 0.6).toBeCloseTo(2000, 4);
    }));

test("the console fills it with what it takes in", () => {
    const [mill, plant] = [new GrainMill(), new SeedPlant()];
    expect(fillInputs(mill)).toEqual(["wheat", "rye", "oats"]);
    expect(fillInputs(mill, "maize")).toEqual([]);
    expect(fillInputs(plant, "maize")).toEqual(["maize"]);
    expect([mill.stockOf("oats"), plant.takes, plant.stockOf("maize")]).toEqual([40_000, "maize", 6000]);
});
