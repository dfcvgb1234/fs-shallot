import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { goodsValue } from "./economy/net-worth";
import { CROP_TYPES, CROPS, GRAINS } from "./fields/crop-types";
import { TREATMENTS } from "./fields/treatment";
import { ALL_GOODS, amountText, goodName, GOODS, MARKET_GOODS, SEED_RATE, seedOf, SPREAD_RATE, worthOf } from "./goods";
import { HayShelter, isStore, Market, Shed, Silo, stockOf, Storehouse, stores, storesFor, storesWith, type StructurePart, Structures } from "./structures";

/** A dairy's cold store, say. */
class ColdStore extends Storehouse {
    readonly kind = "shed" as const;
    readonly label = "Cold store";
    readonly width = 6;
    readonly depth = 5;
    readonly capacity = { milk: 10_000, cheese: 500 };
    parts(): StructurePart[] {
        return [];
    }
}

test("markets buy grain, straw and what a farm makes, and no supplies", () => {
    expect(MARKET_GOODS.slice(0, 7)).toEqual([...GRAINS, "straw", "hay"]);
    for (const good of ALL_GOODS) expect(GOODS[good].sold).toBe(good in new Market().trade);
    expect(GOODS[seedOf("wheat")].sold).toBe(false);
    expect([goodName("wheat-seed"), amountText("flour", 1200), amountText("pigs", 3)]).toEqual(["wheat seed", "1,200 kg", "3 head"]);
});

test("supplies are worth what a square meter of them always cost", () => {
    for (const crop of CROPS) expect(worthOf(seedOf(crop), SEED_RATE)).toBeCloseTo(CROP_TYPES[crop].seed, 5);
    expect(worthOf("solid-fertilizer", SPREAD_RATE.solid)).toBeCloseTo(TREATMENTS.solid.cost, 5);
    expect(worthOf("liquid-fertilizer", SPREAD_RATE.liquid)).toBeCloseTo(TREATMENTS.liquid.cost, 5);
    expect(worthOf("herbicide", SPREAD_RATE.herbicide)).toBeCloseTo(TREATMENTS.herbicide.cost, 5);
});

test("a store takes no more than fits and gives no more than it has", () => {
    const store = new ColdStore();
    expect(isStore(store)).toBe(true);
    expect(isStore(new Shed())).toBe(false);
    expect([store.putIn("milk", 8000), store.putIn("milk", 8000), store.putIn("wool", 10)]).toEqual([8000, 2000, 0]);
    expect([store.takeOut("milk", 9500), store.takeOut("milk", 9500), store.takeOut("cheese", 1)]).toEqual([9500, 500, 0]);
    store.putIn("cheese", 100);
    expect(goodsValue(store)).toBeCloseTo(2800 * 0.8, 6);

    // A silo keeps to one grain, and bales go whole.
    const silo = new Silo();
    expect([silo.putIn("rye", 1e9), silo.spaceFor("wheat"), silo.stockOf("wheat")]).toEqual([silo.capacity, 0, 0]);
    expect([silo.takeOut("wheat", 5), silo.takeOut("rye", 1e9)]).toEqual([0, silo.capacity]);
    expect(silo.spaceFor("wheat")).toBe(silo.capacity);
    const shelter = new HayShelter();
    expect([shelter.putIn("straw", 1100), shelter.stockOf("straw")]).toEqual([1000, 1000]);
    expect([shelter.takeOut("straw", 300), shelter.takeOut("straw", 9999), shelter.stockOf("straw")]).toEqual([500, 500, 0]);
    expect([shelter.putIn("hay", 600), shelter.stockOf("hay"), shelter.stockOf("straw"), shelter.takeOut("straw", 1), shelter.takeOut("hay", 1)]).toEqual([500, 500, 0, 0, 250]);
});

test("only finished stores of one's own count", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const [near, building] = [new ColdStore(), new ColdStore()];
        building.construction = 0.5;
        world.resource(Structures).list = [near, building, new Market(), new Silo()];
        for (const store of [near, building]) store.putIn("milk", 4000);
        expect(stores(world)).toHaveLength(2);
        expect(storesWith(world, "milk")).toEqual([near]);
        expect([storesWith(world, "milk", 5000), storesFor(world, "milk", 7000), storesFor(world, "milk", 6000)]).toEqual([[], [], [near]]);
        expect(stockOf(world, "milk")).toBe(4000);
    } finally {
        app.dispose();
    }
});
