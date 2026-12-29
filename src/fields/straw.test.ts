import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { FIRST_FIELD } from "../countryside/neighbours";
import { goodsValue } from "../economy/net-worth";
import { HayShelter } from "../structures/farm";
import { DEFAULT_SETTINGS, type Heightmap, RESOLUTION } from "../terrain/generate";
import { CROP, CUT, FIELD_ID, Ground, STRAW } from "../terrain/ground";
import { countCells } from "./cover";
import { createField, plant, strawOf, syncCover } from "./index";
import { markSwath, STRAW_WIDTH } from "./field-work";

test("the bits of a cover cell are apart from each other and from any field's id", () => {
    const bits = [FIELD_ID, STRAW, CROP, CUT];
    expect(bits.reduce((a, b) => a + b)).toBe(0xffff);
    expect(bits.reduce((a, b) => a | b)).toBe(0xffff);
    // Room for thousands of neighbours' fields after the first.
    expect(FIRST_FIELD + 4000).toBeLessThan(FIELD_ID);
});

test("straw lies on a field without its cells becoming another's, until the soil is cleared", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), min: 5, max: 5 } as unknown as Heightmap;
        const { cover } = world.resource(Ground);
        cover.reset(1024);
        const field = createField(world, [[0, 0], [40, 0], [40, 40], [0, 40]], { id: FIRST_FIELD + 4000, owner: 1 });
        syncCover(world, map);
        const marked = markSwath(world, field.id, [20, 0], [20, 40], 0, { workWidth: STRAW_WIDTH, reach: 0 }, (value) => value | STRAW);
        expect(marked).toBe(80);
        expect(countCells(cover, field, STRAW)).toEqual({ set: 80, total: 1600 });
        field.straw = { kg: 640, cells: marked, rows: [] };
        plant(world, field.id, null, null);
        expect(field.straw).toBeNull();
    } finally {
        app.dispose();
    }
});

test("every crop but maize leaves straw, and what is stored of it is worth something", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    const { world } = app;
    expect([strawOf("wheat") > 0, strawOf("oats") > 0, strawOf("maize")]).toEqual([true, true, 0]);
    const shelter = new HayShelter();
    expect(goodsValue(world, shelter)).toBe(0);
    for (let i = 0; i < 4; i++) shelter.put("medium");
    // A ton of it: something less than it sells for.
    expect(goodsValue(world, shelter)).toBeGreaterThan(300);
    expect(goodsValue(world, shelter)).toBeLessThan(600);
    app.dispose();
});
