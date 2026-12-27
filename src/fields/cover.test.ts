import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { DEFAULT_SETTINGS, type Heightmap, RESOLUTION } from "../terrain/generate";
import { FIELD_ID, Ground } from "../terrain/ground";
import { countCells } from "./cover";
import type { Point2 } from "./geometry";
import { createField, Fields, syncCover } from "./index";

const square = (x: number, z: number, side = 40): Point2[] => [[x, z], [x + side, z], [x + side, z + side], [x, z + side]];

test("a field that is somewhere else under the same number is taken up there and drawn where it is", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), min: 5, max: 5 } as unknown as Heightmap;
        const { cover } = world.resource(Ground);
        cover.reset(1024);
        const state = world.resource(Fields);
        const at = (x: number, z: number) => {
            const [i, j] = [cover.cell(x), cover.cell(z)];
            return (cover.pageAt(i >> 6, j >> 6)?.data[(j & 63) * 64 + (i & 63)] ?? 0) & FIELD_ID;
        };
        const lay = (points: Point2[][]) => {
            state.list = [];
            points.forEach((outline, i) => createField(world, outline, { id: 8000 + i, owner: 1 }));
            syncCover(world, map);
        };
        createField(world, square(-80, -80));
        const mine = state.list[0]!;
        lay([square(0, 0), square(100, 0)]);
        // The first goes where the second was, which goes elsewhere.
        lay([square(100, 0), square(200, 100)]);
        expect([at(20, 20), at(120, 20), at(220, 120)]).toEqual([0, 8000, 8001]);
        for (const field of state.list) expect(countCells(cover, field, 0).total).toBe(1600);
        // One that stays put keeps what is on it.
        state.list.push(mine);
        syncCover(world, map);
        expect([at(-60, -60), at(120, 20)]).toEqual([mine.id, 8000]);
    } finally {
        app.dispose();
    }
});
