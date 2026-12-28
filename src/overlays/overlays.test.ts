import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { Land, PLAYER, type Plot } from "../countryside/land";
import { CROP_TYPES, CROPS, soilYield } from "../fields/crop-types";
import { cellsInside, type Point2 } from "../fields/geometry";
import { DEFAULT_SETTINGS, generateHeightmap, PRESETS, RESOLUTION, SEA_LEVEL, Terrain } from "../terrain";
import { fertility, slopeAt, SOIL_TYPES, soilAt, soilNoise, suitability, textureClass } from "../terrain/soil";
import { CROP_RAMP, cropColor, LEAST_YIELD, Overlay, OverlayPlugin, overlayText, SOIL_COLORS, soilTypesFound } from ".";
import { Overlaid } from "./colors";
import { survey } from "../countryside/survey";
import { connect } from "../protocol";
import { inProcess } from "../sim/serve";

const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
const cell = map.settings.size / (RESOLUTION - 1);
const at = (k: number): Point2 => [(k % RESOLUTION) * cell - map.settings.size / 2, Math.floor(k / RESOLUTION) * cell - map.settings.size / 2];
const around = ([x, z]: Point2, r: number): Point2[] => [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];

/** A shore away from the map's edge: some of the ground around it is under water, some isn't. */
const shore = (() => {
    for (let k = RESOLUTION * 300 + 300; ; k++) {
        const i = k % RESOLUTION;
        if (i > 300 && i < 700 && map.heights[k]! < SEA_LEVEL && map.heights[k + 1]! > SEA_LEVEL) return at(k);
    }
})();

test("the colors go from the worst ground to the best", () => {
    expect(cropColor(LEAST_YIELD)).toBe(CROP_RAMP[0]);
    expect(cropColor(1)).toBe(CROP_RAMP.at(-1)!);
    expect(new Set(Object.values(SOIL_COLORS)).size).toBe(SOIL_TYPES.length);
});

test("a survey reckons as a harvest does, and leaves water out", () => {
    const points = around(shore, 150);
    const { cells, types, yields } = survey({ points }, map);
    expect(cells.length).toBeGreaterThan(50);
    expect(cells.length).toBeLessThan(cellsInside(points, map).length);
    const noise = soilNoise(map.settings.seed);
    for (let i = 0; i < cells.length; i += 37) {
        const k = cells[i]!;
        const soil = soilAt(map, noise, k);
        const fits = suitability(soil, (Math.atan(slopeAt(map, k)) * 180) / Math.PI);
        expect(SOIL_TYPES[types[i]!]).toBe(textureClass(soil));
        for (const crop of CROPS) expect(yields[crop][i]).toBeCloseTo(soilYield(fits.find((f) => f.name === CROP_TYPES[crop].soil)!.suitability, fertility(soil)), 5);
    }
});

test("only sampled land is colored, and again when the ground is reshaped", async () => {
    const app = await createApp({ defaults: false, plugins: [OverlayPlugin] });
    try {
        const { world } = app;
        connect(world, inProcess(world));
        const mine = around(shore, 150);
        const next = around([shore[0] + 300, shore[1]], 150);
        const plots: Plot[] = [{ id: 1, points: mine, field: null, byRoad: true, owner: PLAYER, price: 0, usable: 0, sampledAt: 0 }, { id: 2, points: next, field: null, byRoad: true, owner: PLAYER, price: 0, usable: 0 }];
        Object.assign(world.resource(Land), { enforced: true, plots });
        const terrain = world.resource(Terrain);
        terrain.map = { ...map, heights: new Float32Array(map.heights) };
        const { data } = world.resource(Overlaid);
        const colored = (points: Point2[]) => cellsInside(points, map).filter((k) => data[k * 4 + 3]).length;
        const overlay = world.resource(Overlay);
        world.step(1 / 60);
        expect(colored(mine)).toBe(0);

        overlay.shown = "soil";
        world.step(1 / 60);
        const dry = colored(mine);
        expect(dry).toBe(survey(plots[0]!, map).cells.length);
        expect(colored(next)).toBe(0);
        const soils = data.slice();
        const { cells } = survey(plots[0]!, map);
        expect(soilTypesFound(world)).toContain(overlayText(world, ...at(cells[0]!)) as never);
        expect(overlayText(world, shore[0] + 300, shore[1])).toBeNull();

        overlay.shown = "wheat";
        world.step(1 / 60);
        expect(data).not.toEqual(soils);
        expect(overlayText(world, ...at(cells[0]!))).toMatch(/^\d+% of the best yield$/);

        plots[1]!.sampledAt = 0;
        world.step(1 / 60);
        expect(colored(next)).toBeGreaterThan(0);

        for (const k of cellsInside(mine, map)) terrain.map.heights[k] = 5;
        terrain.settled++;
        world.step(1 / 60);
        expect(colored(mine)).toBeGreaterThan(dry);
    } finally {
        app.dispose();
    }
});
