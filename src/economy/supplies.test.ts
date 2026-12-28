import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { CROPS } from "../fields/crop-types";
import { seedOf } from "../goods";
import { Intake } from "../planning/intake";
import { LiquidTank, SEED_ROOM, SeedSilo, Structures } from "../structures";
import { Money } from "./money";
import { autoBuy, buyProblem, buySupply, setAutoBuy, setLiquid } from "./supplies";

async function withStores(check: (world: World, silo: SeedSilo, tank: LiquidTank) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const [silo, tank] = [new SeedSilo(), new LiquidTank()];
        silo.construction = tank.construction = null;
        world.resource(Structures).list = [silo, tank];
        check(world, silo, tank);
    } finally {
        app.dispose();
    }
}

test("supplies are in stock and paid at once, as much as fits and there is money for", () =>
    withStores((world, silo) => {
        const money = world.resource(Money);
        money.balance = 10_000;
        expect(buySupply(world, silo, "wheat-seed", 1000)).toBe(true);
        const paid = 10_000 - money.balance;
        // 200 L sow a hectare.
        expect(paid).toBeGreaterThan(0);
        expect(silo.stockOf("wheat-seed")).toBe(1000);
        expect(buySupply(world, silo, "rye-seed", 500)).toBe(true);
        // All seed shares the room.
        expect([silo.total, silo.spaceFor("oats-seed")]).toEqual([1500, SEED_ROOM - 1500]);
        expect(buyProblem(world, silo, "oats-seed", 9000)).toBe("Only 8,500 L more fits");
        expect(buyProblem(world, silo, "herbicide", 10)).toBe("This seed silo doesn't keep herbicide");
        expect(buyProblem(world, silo, "oats-seed", Number.NaN)).toBe("Say how much to buy");
        money.balance = 10;
        expect(buyProblem(world, silo, "oats-seed", 1000)).toMatch(/^You are €[\d,]+ short$/);
        expect(buySupply(world, silo, "oats-seed", 1000)).toBe(false);
        expect(money.balance).toBe(10);
        world.resource(Intake).sandbox = true;
        expect(buySupply(world, silo, "oats-seed", 8500)).toBe(true);
        expect(money.balance).toBe(10);
        expect(buyProblem(world, silo, "rye-seed", 1)).toBe("The seed silo is full");
        expect(silo.goods).toEqual(CROPS.map(seedOf));
    }));

test("a store buys by itself only what it is told to, when little is left and there is money", () =>
    withStores((world, silo) => {
        const money = world.resource(Money);
        autoBuy(world);
        expect(silo.total).toBe(0);
        setAutoBuy(world, silo, "barley-seed", true);
        money.balance = 0;
        autoBuy(world);
        expect(silo.total).toBe(0);
        money.balance = 100_000;
        autoBuy(world);
        autoBuy(world);
        expect([silo.total, silo.stockOf("barley-seed")]).toEqual([2000, 2000]);
        silo.takeOut("barley-seed", 1100);
        autoBuy(world);
        expect(silo.stockOf("barley-seed")).toBe(2900);
        setAutoBuy(world, silo, "barley-seed", false);
        silo.takeOut("barley-seed", 2900);
        autoBuy(world);
        expect(silo.total).toBe(0);
    }));

test("a liquid tank keeps one liquid, and is set to another only when it is empty", () =>
    withStores((world, _, tank) => {
        expect(tank.goods).toEqual(["liquid-fertilizer"]);
        expect(buySupply(world, tank, "liquid-fertilizer", 1000)).toBe(true);
        expect(setLiquid(world, tank, "herbicide")).toBe(false);
        tank.takeOut("liquid-fertilizer", 999.5);
        expect(setLiquid(world, tank, "herbicide")).toBe(true);
        expect([tank.goods, tank.stockOf("liquid-fertilizer"), tank.spaceFor("liquid-fertilizer")]).toEqual([["herbicide"], 0, 0]);
        expect(buySupply(world, tank, "herbicide", 1000)).toBe(true);
    }));
