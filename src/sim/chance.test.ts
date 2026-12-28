import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { mulberry32 } from "../terrain/noise";
import { chance, Chance, seedChance } from "./chance";

const draw = (world: World, use: Parameters<typeof chance>[1], count = 5) => Array.from({ length: count }, chance(world, use));

test("a seed gives the same luck every time, and each use its own", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        seedChance(world, 7);
        const market = draw(world, "market");
        const bays = draw(world, "bays");
        expect(market).not.toEqual(bays);
        seedChance(world, 7);
        // Drawing for another use first changes nothing.
        expect(draw(world, "bays")).toEqual(bays);
        expect(draw(world, "market")).toEqual(market);
        seedChance(world, 8);
        expect(draw(world, "market")).not.toEqual(market);
        // It is the generator the map is made with.
        const from = world.resource(Chance).auction;
        const known = mulberry32(from);
        expect(draw(world, "auction")).toEqual(Array.from({ length: 5 }, known));
        const many = draw(world, "market", 10_000);
        expect(Math.min(...many)).toBeGreaterThanOrEqual(0);
        expect(Math.max(...many)).toBeLessThan(1);
        expect(many.reduce((a, b) => a + b) / many.length).toBeCloseTo(0.5, 1);
    } finally {
        app.dispose();
    }
});
