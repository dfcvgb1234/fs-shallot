import { expect, test } from "bun:test";
import { DEFAULT_SETTINGS, generateHeightmap, RESOLUTION } from "../terrain/generate";
import { cellsInside, perimeter, type Point2, pointInPolygon, polygonArea, selfIntersects } from "./geometry";

const square: Point2[] = [
    [0, 0],
    [20, 0],
    [20, 10],
    [0, 10],
];

test("area and perimeter of a rectangle, either winding", () => {
    expect(polygonArea(square)).toBeCloseTo(200);
    expect(polygonArea([...square].reverse())).toBeCloseTo(200);
    expect(perimeter(square)).toBeCloseTo(60);
});

test("point in polygon, including a concave L shape", () => {
    const l: Point2[] = [
        [0, 0],
        [10, 0],
        [10, 4],
        [4, 4],
        [4, 10],
        [0, 10],
    ];
    expect(pointInPolygon(2, 2, l)).toBe(true);
    expect(pointInPolygon(2, 8, l)).toBe(true);
    expect(pointInPolygon(8, 8, l)).toBe(false);
    expect(pointInPolygon(-1, 2, l)).toBe(false);
});

test("self-intersection: a bow tie crosses, a square does not", () => {
    const bowTie: Point2[] = [
        [0, 0],
        [10, 10],
        [10, 0],
        [0, 10],
    ];
    expect(selfIntersects(bowTie)).toBe(true);
    expect(selfIntersects(square)).toBe(false);
    // While drawing, the open chain of the bow tie already crosses on its third edge.
    expect(selfIntersects(bowTie, true)).toBe(true);
    expect(selfIntersects(square.slice(0, 3), true)).toBe(false);
});

test("cells inside a field match its area", () => {
    const map = generateHeightmap({ ...DEFAULT_SETTINGS, seed: 3 });
    const cell = map.settings.size / (RESOLUTION - 1);
    const field: Point2[] = [
        [-160, -120],
        [140, -100],
        [120, 160],
        [-140, 120],
    ];
    const count = cellsInside(field, map).length;
    expect((count * cell * cell) / polygonArea(field)).toBeCloseTo(1, 1);
});
