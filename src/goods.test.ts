import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { goodsValue } from "./economy/net-worth";
import { CROP_TYPES, CROPS, GRAINS } from "./fields/crop-types";
import { TREATMENTS } from "./fields/treatment";
import { ALL_GOODS, amountText, goodName, GOODS, MARKET_GOODS, SEED_RATE, seedOf, SPREAD_RATE, worthOf } from "./goods";
import { contentsText, HayShelter, isStore, Market, Shed, Silo, stockOf, Storehouse, stores, storesFor, storesWith, type StructurePart, Structures } from "./structures";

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
    expect(goodName("oats-seed")).toBe("oat seed");
});

test("supplies cost the same for a hectare whatever they come in", () => {
    for (const crop of CROPS) expect(worthOf(seedOf(crop), SEED_RATE)).toBeCloseTo(CROP_TYPES[crop].seed, 5);
    expect(TREATMENTS).toMatchObject({ solid: { rate: SPREAD_RATE.solid }, liquid: { rate: SPREAD_RATE.liquid }, herbicide: { rate: SPREAD_RATE.herbicide }, manure: { rate: SPREAD_RATE.manure } });
    expect(Object.values(TREATMENTS).map(({ good, rate }) => Math.round(worthOf(good, rate * 10_000)))).toEqual([400, 550, 250, 0]);
});

test("a store takes no more than fits and gives no more than it has", async () => {
    const store = new ColdStore();
    expect(isStore(store)).toBe(true);
    expect(isStore(new Shed())).toBe(false);
    expect([store.putIn("milk", 8000), store.putIn("milk", 8000), store.putIn("wool", 10)]).toEqual([8000, 2000, 0]);
    expect([store.takeOut("milk", 9500), store.takeOut("milk", 9500), store.takeOut("cheese", 1)]).toEqual([9500, 500, 0]);
    expect(contentsText(store)).toBeNull();
    store.putIn("cheese", 100);
    expect(contentsText(store)).toBe("100 kg of cheese");
    const app = await createApp({ defaults: false, plugins: [] });
    expect(goodsValue(app.world, store)).toBeCloseTo(2800 * 0.8, 6);
    app.dispose();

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
