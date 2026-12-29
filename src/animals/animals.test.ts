import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { MONTH } from "../economy/clock";
import { setSellOrder } from "../economy/market";
import { Money } from "../economy/money";
import { goodsValue } from "../economy/net-worth";
import { STRUCTURE_PRICES } from "../economy/prices";
import type { Point2 } from "../fields/geometry";
import { type Good, GOODS, worthOf } from "../goods";
import { haulStep } from "../haul";
import { haulBales } from "../haul/bales";
import { carrierProblem, GoodsHaul, GoodsRequests, haulGoods, KeptGoods, sellProblem } from "../haul/goods";
import { DockUsers } from "../haul/trips";
import { Intake } from "../planning/intake";
import { Dairy, gainOf, GrainMill, productionRequests, RECIPES } from "../production";
import { contentsText, HayShelter, Market, type Parking, Silo, Storehouse, type Structure, type StructurePart, Structures, VehicleBarn } from "../structures";
import { MediumFeedMixer, FlatBaleTrailer, GrainTruck, LivestockHauler, MilkTanker, MediumStrawBlower, TrackedTractor, type Vehicle, Vehicles } from "../vehicles";
import {
    type AnimalBarn, animalRequests, atOncePrice, BARNS, barnStatus, breedingProblem, buyAnimals, buyProblem, CattleBarn, fillBarn, givingAt, keepAnimals, keepBack, keptForAnimals, MANURE_REACH, ManureStore,
    monthlyWorth, needs, Pigsty, sellAtOnce, sendProblem, sendToMarket, setBrought, SheepBarn,
} from ".";

/** Stands in for the stores that others build. */
class Keep extends Storehouse {
    readonly kind = "shed" as const;
    readonly label = "Keep";
    readonly width = 8;
    readonly depth = 8;
    readonly capacity: Partial<Record<Good, number>>;
    constructor(capacity: Partial<Record<Good, number>>, full = true) {
        super();
        this.capacity = capacity;
        if (full) Object.assign(this.stock, capacity);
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

/** A yard with machines in their bays, where animals live and goods are hauled. */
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
        world.resource(GoodsRequests).push(productionRequests, animalRequests);
        world.resource(KeptGoods).push(keptForAnimals);
        world.resource(DockUsers).push(() => world.resource(GoodsHaul).jobs);
        const step = () => {
            for (const vehicle of world.resource(Vehicles).list) vehicle.advance(0.1);
            haulStep(world, 0.1);
            haulBales(world, 0.1);
            haulGoods(world, 0.1);
            keepAnimals(world, 0.1);
        };
        // The first look at a map clears what is on the vehicles.
        step();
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
const money = (world: World) => world.resource(Money).balance;
const full = <B extends AnimalBarn>(barn: B): B => {
    fillBarn(barn);
    return barn;
};
/** Let a barn alone live for a time, in steps as the game takes them. */
const pass = (barn: AnimalBarn, months: number) => {
    for (let left = months; left > 1e-9; left -= 1 / 180) barn.live(Math.min(left, 1 / 180));
};

for (const Type of BARNS) {
    const { animal, type } = new Type();
    test(`${animal}: a full barn gives what its table says, and uses up as much as it says`, () => {
        const barn = full(new Type());
        barn.stock[barn.type.product] = 0;
        const [feed, straw] = [barn.feed, barn.stockOf("straw")];
        pass(barn, 0.5);
        const { places, eats, gives, product, manure } = type;
        expect(feed - barn.feed).toBeCloseTo((places * eats) / 2, 4);
        expect(straw - barn.stockOf("straw")).toBeCloseTo((places * type.straw) / 2, 4);
        expect(barn.manure).toBeCloseTo((places * manure) / 2, 4);
        expect(barn.stockOf(product)).toBeCloseTo((places * gives) / 2, 4);
        expect([barn.care, barn.herd, barn.outlook]).toEqual([1, places, 1]);
    });

    test(`${animal}: without anything they give less and less, then nothing, never breed, and never die`, () => {
        const barn = new Type();
        barn.herd = 10;
        pass(barn, 0.25);
        expect(barn.care).toBeCloseTo(0.75, 6);
        expect(givingAt(barn.care)).toBeCloseTo(0.5, 6);
        pass(barn, 0.25);
        const there = barn.stockOf(type.product);
        pass(barn, 24);
        expect([barn.herd, barn.growing, barn.stockOf(type.product), barn.manure]).toEqual([10, expect.any(Number), there, 0]);
        // They lie clean, so that much is left of it.
        expect(barn.care).toBeCloseTo(0.25, 6);
        // Kept well again, they come round.
        const grown = barn.growing;
        barn.putIn(type.feeds[0]!, 5000);
        barn.putIn("straw", 1000);
        pass(barn, 0.75);
        expect(barn.care).toBeCloseTo(1, 6);
        expect(barn.stockOf(type.product)).toBeGreaterThan(there);
        expect(barn.growing + barn.herd - 10).toBeGreaterThan(grown);
    });

    test(`${animal}: they breed while they are well kept and there are places`, () => {
        const barn = new Type();
        barn.herd = type.places - 2;
        for (let month = 0; month < 6; month++) {
            fillFood(barn);
            barn.manure = 0;
            pass(barn, 1);
        }
        expect([barn.herd, barn.growing]).toEqual([type.places, 0]);
        expect(breedingProblem(barn)).toBe("All places are taken");
        const lone = new Type();
        lone.herd = 1;
        fillFood(lone);
        pass(lone, 1);
        expect([lone.herd, lone.growing]).toEqual([1, 0]);
    });

    test(`${animal}: a well kept barn pays for itself and its animals in a few game years`, async () => {
        const app = await createApp({ defaults: false, plugins: [] });
        const barn = full(new Type());
        const price = STRUCTURE_PRICES[barn.kind].cost + worthOf(animal, type.places);
        const month = monthlyWorth(app.world, barn);
        app.dispose();
        expect(month).toBeGreaterThan(0);
        const years = price / month / 12;
        expect(years).toBeGreaterThan(1);
        expect(years).toBeLessThan(4);
        // And sooner with the building that works up what they give, which takes that of one or two barns.
        const [recipe] = Object.values(RECIPES).filter(({ makes }) => makes.some(({ good }) => good === type.product));
        const making = recipe!.makes.find(({ good }) => good === type.product)!;
        const made = type.places * type.gives;
        expect(recipe!.rate / made).toBeGreaterThanOrEqual(1);
        expect(recipe!.rate / made).toBeLessThan(2.2);
        expect(made * (gainOf(making) - recipe!.cost / recipe!.rate)).toBeGreaterThan(month * 0.2);
    });
}

const fillFood = (barn: AnimalBarn) => {
    const [feed] = barn.type.feeds;
    barn.putIn(feed!, barn.spaceFor(feed!));
    barn.putIn("straw", barn.spaceFor("straw"));
};

test("it makes no difference how the time is cut up", () =>
    onFarm([], ({ world, put }) => {
        const run = (steps: number[]) => {
            world.resource(Structures).list = [];
            const barns = BARNS.map((Type, i) => {
                const barn = put(new Type(), [i * 30, 0]);
                barn.herd = 25;
                barn.putIn(barn.type.feeds[0]!, 2000 + 1000 * i);
                barn.putIn("straw", 400);
                return barn;
            });
            const store = put(new ManureStore(), [30, 20]);
            store.stock.manure = 76_000;
            for (const seconds of steps) keepAnimals(world, seconds);
            return [store.stockOf("manure"), ...barns.flatMap((b) => [b.herd, b.growing, b.care, b.manure, b.feed, b.stockOf("straw"), b.stockOf(b.type.product)])];
        };
        const whole = run([MONTH]);
        for (const steps of [Array(900).fill(1), Array(9000).fill(0.1), [400, 3, 497]]) for (const [i, value] of run(steps).entries()) expect(value).toBeCloseTo(whole[i]!, 6);
    }));

test("grown pigs come whole, and several kinds of grain are eaten side by side out of one room", () => {
    const sty = new Pigsty();
    sty.herd = 40;
    sty.putIn("barley", 10_000);
    sty.putIn("wheat", 10_000);
    expect([sty.feed, sty.stockOf("wheat"), sty.spaceFor("oats")]).toEqual([16_000, 6000, 0]);
    sty.putIn("straw", 1600);
    pass(sty, 0.99);
    expect(sty.penned).toBe(39);
    expect(sty.stockOf("wheat") / sty.stockOf("barley")).toBeCloseTo(0.6, 6);
    // The pen is full at 80: they stop growing, and nothing is lost.
    pass(sty, 0.02);
    sty.stock.pigs = 80;
    pass(sty, 0.5);
    expect(sty.penned).toBe(80);
    sty.takeOut("pigs", 1);
    pass(sty, 0.2);
    expect(sty.penned).toBe(80);
});

test("manure goes to a store that stands near, else it piles up and care falls", () =>
    onFarm([], ({ world, put }) => {
        const barn = full(put(new CattleBarn(), [0, 0]));
        const month = () => {
            fillFood(barn);
            barn.stock.milk = 0;
            keepAnimals(world, MONTH);
        };
        const clean = () => needs(world, barn)[2]!;
        month();
        expect(barn.manure).toBeCloseTo(10_000, 3);
        month();
        expect(barn.manure).toBeCloseTo(10_000, 3);
        expect([barn.care, clean().met]).toEqual([expect.closeTo(0.75, 3), false]);
        expect(clean().problem).toBe("Manure is piling up: build a manure store within 80 m");
        put(new ManureStore(), [0, MANURE_REACH + 1]);
        month();
        expect(clean().met).toBe(false);
        const near = put(new ManureStore(), [0, MANURE_REACH - 1]);
        month();
        expect([barn.manure, clean().met, clean().problem]).toEqual([0, true, null]);
        expect(near.stockOf("manure")).toBeGreaterThan(19_000);
        expect(barn.care).toBeGreaterThan(0.95);
        near.stock.manure = near.capacity.manure;
        month();
        expect(clean().problem).toBe("The manure store is full: have it spread on a field");
    }));

test("animals are bought at once, and sold through the pen or on the spot", () =>
    onFarm([], ({ world, put }) => {
        const barn = put(new CattleBarn());
        world.resource(Money).balance = 32_000;
        expect(buyProblem(world, barn, 41)).toBe("There are only 40 places left");
        expect(buyProblem(world, barn, 30)).toBe("You are €13,000 short");
        expect(buyAnimals(world, barn, 20)).toBe(true);
        expect([barn.herd, money(world)]).toEqual([20, 2000]);
        expect(contentsText(barn)).toBe("20 cattle");
        expect(goodsValue(world, barn)).toBeCloseTo(30_000 * 0.8, 6);
        expect(sendProblem(world, barn, 2)).toBe("There is no market");
        const [poor, rich] = [put(new Market()), put(new Market())];
        poor.trade.cattle.base = 1000;
        rich.trade.cattle.base = 1600;
        expect(sendToMarket(world, barn, 5)).toBe(true);
        expect([barn.herd, barn.penned, rich.trade.cattle.order?.left, poor.trade.cattle.order]).toEqual([15, 5, 5, null]);
        // Two of them stay after all.
        expect(keepBack(world, barn, 2)).toBe(true);
        expect([barn.herd, barn.penned, rich.trade.cattle.order?.left]).toEqual([17, 3, 3]);
        // And on the spot, those in the pen go first.
        expect(sellAtOnce(world, barn, 4)).toBe(true);
        expect([barn.herd, barn.penned, rich.trade.cattle.order, money(world)]).toEqual([16, 0, null, 2000 + atOncePrice(world, barn, 4)]);
        expect(atOncePrice(world, barn, 4)).toBe(4200);
        expect(sellAtOnce(world, barn, 17)).toBe(false);
        // The pen takes no more than 20.
        barn.herd = 40;
        expect(sendProblem(world, barn, 21)).toBe("There aren't that many");
        sendToMarket(world, barn, 20);
        expect(sendProblem(world, barn, 1)).toBe("The pen is full");
    }));

test("grown pigs that no market is to buy go before breeding ones", () =>
    onFarm([], ({ world, put }) => {
        const sty = put(new Pigsty());
        const market = put(new Market());
        sty.herd = 30;
        sty.stock.pigs = 12;
        sendToMarket(world, sty, 10);
        expect([sty.herd, sty.penned, market.trade.pigs.order?.left]).toEqual([30, 12, 10]);
        sendToMarket(world, sty, 5);
        expect([sty.herd, sty.penned, market.trade.pigs.order?.left]).toEqual([27, 15, 15]);
    }));

test("an order covers the pens of all barns, and those on the way, before breeding animals are taken", () =>
    onFarm([new TrackedTractor(), new LivestockHauler()], ({ world, put, until }) => {
        const [a, b] = [put(new Pigsty(), [40, 0]), put(new Pigsty(), [40, 60])];
        const market = put(new Market(), [140, 0]);
        for (const sty of [a, b]) Object.assign(sty, { herd: 20 }).stock.pigs = 10;
        sendToMarket(world, a, 10);
        sendToMarket(world, b, 5);
        expect([b.herd, b.penned, market.trade.pigs.order?.left]).toEqual([20, 10, 15]);
        // Those that go on the spot weren't sold yet, so the order stands.
        expect(sellAtOnce(world, b, 5)).toBe(true);
        expect(market.trade.pigs.order?.left).toBe(15);
        const hauler = world.resource(Vehicles).list.find((v) => v instanceof LivestockHauler)!;
        until(() => hauler.hold.amount === 10);
        a.stock.pigs = 4;
        sendToMarket(world, a, 4);
        expect(a.herd).toBe(20);
    }));

test("the last animal is sold as well: one alone, and one more than the trailer takes", async () => {
    for (const count of [1, 11])
        await onFarm([new TrackedTractor(), new LivestockHauler()], ({ world, put, until }) => {
            const barn = put(new CattleBarn(), [40, 0]);
            const market = put(new Market(), [140, 0]);
            barn.herd = 20;
            sendToMarket(world, barn, count);
            until(() => market.trade.cattle.order === null && world.resource(GoodsHaul).jobs.length === 0);
            expect([market.trade.cattle.unpaid, barn.penned, barn.herd]).toEqual([count, 0, 20 - count]);
        });
});

test("a barn that has run out is brought the last of the hay, but no trip is made for a bale while there is enough", () =>
    onFarm([new TrackedTractor(), new MediumFeedMixer()], ({ world, put, until }) => {
        const barn = put(new CattleBarn(), [40, 0]);
        const shelter = put(new HayShelter(), [100, 0]);
        barn.herd = 30;
        const fed = () => needs(world, barn)[0]!;
        expect(fed().problem).toBe("There is no hay in store");
        for (let i = 0; i < 4; i++) shelter.put("medium", "hay");
        barn.stock.hay = 8000;
        expect([animalRequests(world), fed().problem]).toEqual([[], "There is too little hay in store"]);
        barn.stock.hay = 0;
        until(() => barn.feed > 500);
        expect(shelter.hay).toBe(0);
    }));

test("no straw is lost at a shelter with large bales, and a wagon goes home with less than a bale", () =>
    onFarm([new TrackedTractor(), new MediumStrawBlower()], ({ world, put, until }) => {
        const barn = put(new CattleBarn(), [40, 0]);
        const shelter = put(new HayShelter(), [100, 0]);
        for (let i = 0; i < 20; i++) shelter.put("large");
        barn.herd = 1;
        const blower = world.resource(Vehicles).list.find((v) => v instanceof MediumStrawBlower)!;
        const { hold } = blower;
        until(() => hold.amount > 3000 && blower.task!.startsWith("Taking"));
        expect(shelter.straw + hold.amount).toBe(6000);
        // The barn fills up meanwhile, but for what leaves less than a bale on the wagon.
        barn.stock.straw = barn.type.strawRoom - hold.amount + 130;
        until(() => blower.task === null);
        expect(hold.amount).toBeGreaterThan(0);
        expect(hold.amount).toBeLessThan(250);
    }));

test("in the sandbox animals cost nothing, want for nothing and use nothing up", () =>
    onFarm([], ({ world, put }) => {
        world.resource(Intake).sandbox = true;
        const barn = put(new SheepBarn());
        const before = money(world);
        expect(buyAnimals(world, barn, 60)).toBe(true);
        keepAnimals(world, MONTH * 2);
        expect([money(world), barn.care, barn.feed, animalRequests(world)]).toEqual([before, 1, 0, []]);
        expect(barn.stockOf("wool")).toBeCloseTo(960, 6);
        expect(needs(world, barn).every((need) => need.met && need.problem === null)).toBe(true);
    }));

test("hay and straw are brought by the wagons for it alone, and the milk is fetched for a dairy and a market", () =>
    onFarm([new TrackedTractor(), new MediumFeedMixer(), new TrackedTractor(), new MediumStrawBlower(), new MilkTanker(), new FlatBaleTrailer()], ({ world, put, until }) => {
        const barn = put(new CattleBarn(), [0, 100]);
        const hay = put(new Keep({ hay: 30_000 }), [80, 100]);
        const straw = put(new Keep({ straw: 10_000 }), [160, 100]);
        const trailer = world.resource(Vehicles).list.find((v) => v instanceof FlatBaleTrailer)!;
        expect(animalRequests(world)).toEqual([]);
        barn.herd = 40;
        const wanted = animalRequests(world);
        expect(wanted.map(({ good, amount, priority }) => [good, amount, priority])).toEqual([["hay", 24_000, 4], ["straw", 6000, 4]]);
        until(() => barn.stockOf("hay") >= 12_000 && barn.stockOf("straw") >= 4500);
        expect(trailer.task).toBeNull();
        expect(needs(world, barn).map((need) => need.met)).toEqual([true, true, true]);
        expect(hay.stockOf("hay")).toBeLessThan(18_001);
        expect(straw.stockOf("straw")).toBeLessThan(6000);
        const dairy = put(new Dairy(), [0, 200]);
        until(() => dairy.stockOf("milk") > 1000);
        dairy.unsupplied.add("milk");
        const market = put(new Market(), [200, 200]);
        setSellOrder(world, market, "milk", Infinity);
        until(() => market.trade.milk.unpaid > 0);
    }));

test("a trailer with straw or a truck with grain never goes to a barn, and a mixer brings what is left back to a store", () =>
    onFarm([new TrackedTractor(), new MediumFeedMixer(), new GrainTruck()], ({ world, put, until }) => {
        const barn = put(new CattleBarn(), [0, 100]);
        const store = put(new Keep({ hay: 30_000 }, false), [80, 100]);
        const mixer = world.resource(Vehicles).list[1] as MediumFeedMixer;
        const truck = world.resource(Vehicles).list[2] as GrainTruck;
        const sty = put(new Pigsty(), [150, 100]);
        sty.herd = 10;
        truck.bed.put("barley", 4000);
        mixer.hold.put("hay", 900);
        barn.stock.hay = barn.capacity.hay;
        until(() => store.stockOf("hay") >= 900);
        expect([mixer.hold.amount, sty.feed, truck.task]).toEqual([0, 0, null]);
    }));

test("pigs get the cheapest grain that is ticked, one kind at a time, but not what is sold", () =>
    onFarm([new TrackedTractor(), new MediumFeedMixer()], ({ world, put, until }) => {
        const sty = put(new Pigsty(), [0, 100]);
        const store = put(new Keep({ barley: 9000, rye: 9000, wheat: 9000 }), [80, 100]);
        sty.herd = 40;
        const cheapest = (["barley", "rye", "wheat"] as const).toSorted((a, b) => GOODS[a].price - GOODS[b].price);
        expect(animalRequests(world).map((r) => r.good)).toEqual([cheapest[0]!]);
        setBrought(world, sty, cheapest[0]!, false);
        expect(animalRequests(world).map((r) => r.good)).toEqual([cheapest[1]!]);
        const market = put(new Market(), [300, 100]);
        setSellOrder(world, market, cheapest[1]!, 9000);
        expect(animalRequests(world).map((r) => r.good)).toEqual([cheapest[2]!]);
        until(() => sty.stockOf(cheapest[2]!) > 5000);
        expect(store.stockOf(cheapest[2]!)).toBeLessThan(4000);
    }));

test("sold animals leave on the livestock trailer, for the market and the butcher", () =>
    onFarm([new TrackedTractor(), new LivestockHauler()], ({ world, put, until }) => {
        const barn = put(new CattleBarn(), [0, 100]);
        const market = put(new Market(), [150, 100]);
        barn.herd = 20;
        sendToMarket(world, barn, 12);
        until(() => market.trade.cattle.unpaid >= 12);
        expect([barn.herd, barn.penned, market.trade.cattle.order]).toEqual([20 - 12, 0, null]);
    }));

test("it tells what is missing and what to do", () =>
    onFarm([], ({ world, put }) => {
        const barn = put(new CattleBarn());
        const problems = () => needs(world, barn).map((need) => need.problem);
        expect(barnStatus(world, barn)).toBe("Empty: buy some animals");
        barn.herd = 40;
        expect(barnStatus(world, barn)).toBe("Giving about 10,000 L of milk a month");
        expect(problems()).toEqual(["Buy a feed mixer wagon to bring the animals hay", "Buy a straw blower to bed the animals down with straw", null]);
        world.resource(Vehicles).list.push(new MediumFeedMixer(), new MediumStrawBlower());
        expect(problems()[0]).toBe("Buy a tractor to pull the feed mixer wagon");
        world.resource(Vehicles).list.push(new TrackedTractor());
        expect(problems()).toEqual(["There is no hay in store", "There is no straw in store", null]);
        const store = put(new Keep({ hay: 9000 }));
        store.stock.hay = 200;
        expect(problems()[0]).toBe("There is too little hay in store");
        const buyer = put(new Market());
        store.stock.hay = 500;
        setSellOrder(world, buyer, "hay", 400);
        expect(problems()[0]).toBe("There is too little hay in store that isn't kept for a market's order");
        setSellOrder(world, buyer, "hay", 0);
        store.stock.hay = 9000;
        expect(problems()[0]).toBe("Waiting for a free vehicle");
        setBrought(world, barn, "hay", false);
        expect(problems()[0]).toBe("No hay is brought: tick it under Supply");
        barn.stock.milk = 20_000;
        expect(barnStatus(world, barn)).toBe("Full of milk: have a market buy it");
        setSellOrder(world, put(new Market()), "milk", 1000);
        expect(barnStatus(world, barn)).toBe("Full of milk: Buy a tanker to haul the milk");
        barn.stock.milk = 0;
        barn.care = 0.4;
        expect(barnStatus(world, barn)).toBe("Too badly kept to give any milk");
        expect(carrierProblem(world, "hay")).toBe("Buy a bale trailer to haul the hay");
    }));

test("a market that buys all the hay leaves what the animals need, but gets an amount it was promised", () =>
    onFarm([new TrackedTractor(), new FlatBaleTrailer()], ({ world, put, until }) => {
        const shelter = put(new HayShelter(), [0, 100]);
        const market = put(new Market(), [120, 100]);
        const barn = put(new SheepBarn(), [-60, 200]);
        shelter.putIn("hay", 12_000);
        barn.herd = 30;
        expect(keptForAnimals(world, "hay")).toBe(3000);
        setSellOrder(world, market, "hay", Infinity);
        until(() => market.trade.hay.unpaid >= 9000);
        expect(shelter.stockOf("hay")).toBe(3000);
        expect(sellProblem(world, market, "hay")).toBe("The hay there is, is kept for your animals");
        // Straw isn't touched by that, nor by what isn't there.
        expect(keptForAnimals(world, "straw")).toBe(0);
        setSellOrder(world, market, "hay", 1000);
        until(() => market.trade.hay.unpaid > 9000);
        // Nothing is kept for an empty barn.
        barn.herd = 0;
        setSellOrder(world, market, "hay", Infinity);
        until(() => shelter.stockOf("hay") === 0);
    }));

test("the feed grain of pigs is left by a market and a mill, which take the rest", () =>
    onFarm([new GrainTruck()], ({ world, put, until }) => {
        const silo = put(new Silo(), [0, 100]);
        silo.putIn("wheat", 20_000);
        const sty = put(new Pigsty(), [-60, 200]);
        sty.herd = 20;
        expect([keptForAnimals(world, "wheat"), keptForAnimals(world, "barley")]).toEqual([8000, 0]);
        const mill = put(new GrainMill(), [80, 100]);
        until(() => silo.stockOf("wheat") <= 8001 && world.resource(GoodsHaul).jobs.length === 0);
        expect(silo.stockOf("wheat")).toBeCloseTo(8000, 3);
        expect(mill.stockOf("wheat")).toBeCloseTo(12_000, 3);
        mill.unsupplied.add("wheat");
        silo.putIn("wheat", 20_000 - silo.grain);
        const market = put(new Market(), [160, 100]);
        setSellOrder(world, market, "wheat", Infinity);
        until(() => market.trade.wheat.unpaid > 0);
        until(() => world.resource(Vehicles).list[0]!.task === null);
        expect(silo.stockOf("wheat")).toBeGreaterThanOrEqual(8000);
        // The pigs do without it: it goes as well.
        setBrought(world, sty, "wheat", false);
        silo.putIn("wheat", 10_000);
        until(() => silo.stockOf("wheat") < 8000);
    }));

test("hay is fetched out of a shelter in whole bales, and not what a trailer is coming for", () =>
    onFarm([new TrackedTractor(), new MediumFeedMixer(), new TrackedTractor(), new FlatBaleTrailer()], ({ world, put, until }) => {
        const shelter = put(new HayShelter(), [0, 100]);
        const barn = put(new CattleBarn(), [100, 100]);
        const market = put(new Market(), [0, 300]);
        shelter.putIn("hay", 18_000);
        setSellOrder(world, market, "hay", 6000);
        barn.herd = 20;
        until(() => market.trade.hay.unpaid >= 6000 && barn.stockOf("hay") > 5000);
        expect(market.trade.hay.unpaid).toBe(6000);
        until(() => shelter.stockOf("hay") === 0);
    }));
