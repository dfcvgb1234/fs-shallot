import { describe, expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock, MONTH, today } from "../economy/clock";
import { STARTING_MONEY } from "../economy/prices";
import { createField, CROP_TYPES, type Field, Fields, growCrops, ownFields, sowable } from "../fields";
import { harvestProblem } from "../fields/harvest";
import { tillProblem } from "../fields/tillage";
import { sowProblem } from "../fields/sowing";
import { polygonArea, selfIntersects } from "../fields/geometry";
import { DEFAULT_SETTINGS, generateHeightmap, PRESETS, Terrain } from "../terrain";
import { mulberry32 } from "../terrain/noise";
import { firstPlot, Land, type Plot } from "./land";
import { layOut } from "./layout";
import { farmable } from "./parcels";
import { FIRST_FIELD, NeighboursPlugin, plantNeighbours, settle, tend } from "./neighbours";

const BUDGET = STARTING_MONEY * 0.3;
const landOf = (preset: string, size: number, seed: number) => {
    const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS[preset], size, seed });
    const layout = layOut(map);
    return { map, near: layout.markets[0]!.drive[0]!, plots: layout.parcels.map((p): Plot => ({ ...p, owner: null })) };
};

describe.each([["Farmland", 4096, 1234], ["Farmland", 2048, 1], ["Highlands", 4096, 77]] as const)("%s, %d m, seed %d", (preset, size, seed) => {
    const { map, near, plots } = landOf(preset, size, seed);
    const neighbours = settle(plots, near, BUDGET, mulberry32(seed));

    test("about half the land is the neighbours', and good land by the market is left to start on", () => {
        expect(neighbours.length).toBeGreaterThan(1);
        expect(new Set(neighbours.map((n) => n.name)).size).toBe(neighbours.length);
        for (const { id } of neighbours) expect(plots.some((p) => p.owner === id)).toBe(true);
        const wanted = plots.filter((p) => p.byRoad && farmable(p));
        expect(plots.every((p) => p.owner === null || wanted.includes(p))).toBe(true);
        const owned = plots.filter((p) => p.owner !== null).length / wanted.length;
        expect(owned).toBeGreaterThan(0.35);
        expect(owned).toBeLessThan(0.7);
        const first = firstPlot(plots, near, BUDGET)!;
        expect(first.price).toBeLessThanOrEqual(BUDGET);
        expect(first.usable).toBeGreaterThan(40_000);
    });

    test("they sow and cut in the right months, all year, and none of it is the player's", async () => {
        const app = await createApp({ defaults: false, plugins: [] });
        try {
            const { world } = app;
            world.resource(Terrain).map = map;
            Object.assign(world.resource(Land), { plots, neighbours });
            plantNeighbours(world, near);
            const { list } = world.resource(Fields);
            expect(list.length).toBeGreaterThan(plots.filter((p) => p.owner).length * 0.6);
            expect(list.reduce((sum, f) => sum + polygonArea(f.points), 0)).toBeLessThan(8_000_001);
            for (const f of list) {
                expect(selfIntersects(f.points)).toBe(false);
                expect(f.id).toBeGreaterThanOrEqual(FIRST_FIELD);
            }
            const standing = list.filter((f) => f.crop).length / list.length;
            expect(standing).toBeGreaterThan(0.2);
            expect(standing).toBeLessThan(0.8);
            const mine = createField(world, [[0, 0], [50, 0], [50, 50]]);
            expect([mine.id, ownFields(world)]).toEqual([1, [mine]]);

            const theirs = list.filter((f): f is Field => f.owner !== 0);
            let sown = 0;
            let cut = 0;
            let least = Infinity;
            for (let step = 0; step < 24 * 12; step++) {
                world.resource(Clock).elapsed += MONTH / 12;
                for (const field of theirs) {
                    const { crop, growth } = field;
                    if (!tend(world, field)) continue;
                    if (crop) {
                        const month = Math.floor(today(world)) % 12;
                        const [from, to] = CROP_TYPES[crop].harvest;
                        expect(month >= from && month <= to).toBe(true);
                        expect(growth!.ripe).toBeLessThanOrEqual(today(world));
                        cut++;
                    } else {
                        expect(sowable(field.crop!, today(world))).toBe(true);
                        expect(field.crop).not.toBe(field.previous);
                        sown++;
                    }
                }
                growCrops(world);
                least = Math.min(least, sowProblem(world, theirs[0]!.id, "oats") === null ? 0 : 1);
                expect(harvestProblem(world, theirs[0]!.id)).toBe("It isn't your field");
            }
            expect(least).toBe(1);
            const bare = theirs.find((f) => !f.crop)!;
            for (const soil of ["stubble", "worked"] as const) {
                bare.soil = soil;
                expect(tillProblem(world, bare.id, soil === "stubble" ? "plough" : "seedbed")).toBe("It isn't your field");
            }
            // Two years: every field about two crops.
            expect(sown).toBeGreaterThan(theirs.length);
            expect(cut).toBeGreaterThan(theirs.length);
            expect(theirs.every((f) => f.note === "")).toBe(true);
            expect(mine.crop).toBeNull();
        } finally {
            app.dispose();
        }
    });
});

test("the plugin tends one field a frame", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const world: World = app.world;
        const { map, near, plots } = landOf("Farmland", 2048, 1);
        world.resource(Terrain).map = map;
        Object.assign(world.resource(Land), { plots, neighbours: settle(plots, near, BUDGET, mulberry32(1)) });
        plantNeighbours(world, near);
        const state = world.resource(Fields);
        const changes = () => state.list.reduce((sum, f) => sum + f.sown, 0);
        world.resource(Clock).elapsed += MONTH * 6.9;
        for (let i = 0; i < 5; i++) {
            const before = changes();
            NeighboursPlugin.systems![0]!.update!(world);
            expect(changes()).toBe(before + 1);
        }
    } finally {
        app.dispose();
    }
});
