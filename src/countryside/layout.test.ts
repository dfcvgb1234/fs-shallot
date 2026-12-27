import { expect, test } from "bun:test";
import { type Point2, polygonArea } from "../fields/geometry";
import { DEFAULT_SETTINGS, generateHeightmap, PRESETS } from "../terrain/generate";
import { layOut } from "./layout";
import { casesOf, checkLayouts } from "./layout-checks";
import { cut } from "./polygons";

const square: Point2[] = [[0, 0], [100, 0], [100, 100], [0, 100]];

test("an outline is cut in two along a line that meets it", () => {
    for (const loop of [square, [...square].reverse()]) {
        const halves = cut(loop, [25, 50], [0, 1])!;
        expect(halves.map((h) => Math.round(polygonArea(h))).sort()).toEqual([2500, 7500]);
    }
    expect(cut(square, [200, 0], [0, 1])).toBeNull();
});

// The other half is in layout-more.test.ts, to run beside it.
checkLayouts(casesOf(Object.keys(PRESETS).filter((_, i) => i % 2 === 0)));

test("the same map gets the same countryside", () => {
    const map = generateHeightmap({ ...DEFAULT_SETTINGS, size: 2048, seed: 9 });
    expect(layOut(map)).toEqual(layOut(map));
});
