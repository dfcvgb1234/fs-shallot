import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { bareMap, buildFarms, STRESS_LAND } from "../bench/farms";
import { Clock, MONTH } from "../economy/clock";
import { Money } from "../economy/money";
import { Fields } from "../fields";
import { CUT, DEFAULT_SETTINGS, Ground, regenerate } from "../terrain";
import { Vehicles } from "../vehicles";
import { withoutWeather } from "../weather";
import { SimPlugin } from ".";

/** Cells of the ground that are cut. */
function cut(cover: ReturnType<typeof Ground.create>["cover"]): number {
    let sum = 0;
    for (const { data } of cover.pages.values()) for (const cell of data) if (cell & CUT) sum++;
    return sum;
}

test("a farm works for a month without a graphics device", async () => {
    const app = await createApp({ defaults: false, plugins: [SimPlugin] });
    try {
        const { world } = app;
        bareMap(world);
        withoutWeather(world);
        regenerate(world, { ...DEFAULT_SETTINGS, ...STRESS_LAND });
        world.step(1 / 60);
        const { fields } = buildFarms(world, 8);
        const clock = world.resource(Clock);
        const { list } = world.resource(Vehicles);
        const cover = world.resource(Ground).cover;
        const from = { at: clock.elapsed, money: world.resource(Money).balance, driven: list.map((v) => v.odometer), cut: cut(cover) };
        while (clock.elapsed < from.at + MONTH) {
            clock.skip = 30;
            world.step(1 / 60);
        }
        expect(world.resource(Fields).list).toHaveLength(fields);
        const driven = list.map((v, i) => v.odometer - from.driven[i]!);
        expect(Math.max(...driven)).toBeGreaterThan(1000);
        expect(driven.filter((meters) => meters > 100).length).toBeGreaterThan(2);
        expect(cut(cover)).toBeGreaterThan(from.cut);
        expect(world.resource(Money).balance).not.toBe(from.money);
    } finally {
        app.dispose();
    }
}, 30_000);
