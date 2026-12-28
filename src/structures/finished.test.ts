import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { markets } from "../economy/market";
import { Driving } from "../vehicles";
import { Market, Structures } from ".";

test("the finished buildings of a kind are listed once while machines are driven, and again when there are others", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const structures = world.resource(Structures);
        const driving = world.resource(Driving);
        const add = (construction: number | null = null) => {
            const market = Object.assign(new Market(), { construction });
            structures.list.push(market);
            return market;
        };
        const first = add();
        const site = add(0.5);
        expect(markets(world)).toEqual([first]);
        Object.assign(driving, { on: true, run: 1 });
        const list = markets(world);
        expect(list).toEqual([first]);
        expect(markets(world)).toBe(list);
        // Built, pulled down, and finished by the next frame.
        const second = add();
        expect(markets(world)).toEqual([first, second]);
        structures.list = structures.list.filter((s) => s !== first);
        expect(markets(world)).toEqual([second]);
        site.construction = null;
        driving.run++;
        expect(markets(world)).toEqual([site, second]);
        driving.on = false;
        site.construction = 0.5;
        expect(markets(world)).toEqual([second]);
    } finally {
        app.dispose();
    }
});
