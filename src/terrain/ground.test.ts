import { expect, test } from "bun:test";
import { decodeRoad, encodeRoad, Ground, PAGE, ROAD_FAR } from "./ground";

test("pages exist only where something is, and cells round-trip through world coordinates", () => {
    const { cover } = Ground.create();
    cover.reset(4096);
    expect(cover.get(10, 10)).toBe(0);
    expect(cover.pages.size).toBe(0);
    const [i, j] = [cover.cell(-2048), cover.cell(2047.9)];
    expect([i, j]).toEqual([0, 4095]);
    expect(cover.center(i)).toBe(-2047.5);
    const page = cover.ensure(i >> 6, j >> 6);
    page.data[(j & 63) * PAGE + (i & 63)] = 42;
    expect(cover.get(i, j)).toBe(42);
    expect(cover.get(-1, 0)).toBe(0);
    expect(cover.get(4096, 0)).toBe(0);

    // A removed page's place in the atlas goes to the next one.
    const { slot } = page;
    cover.remove(page);
    expect(cover.get(i, j)).toBe(0);
    expect(cover.ensure(3, 3).slot).toBe(slot);
});

test("road distances survive their byte to within a few centimeters", () => {
    for (let d = -4; d <= 8; d += 0.13) expect(Math.abs(decodeRoad(encodeRoad(d)) - d)).toBeLessThan(0.025);
    expect(decodeRoad(encodeRoad(100))).toBe(ROAD_FAR);
    const { roads } = Ground.create();
    roads.reset(1024);
    expect(decodeRoad(roads.get(5, 5, 1))).toBe(ROAD_FAR);
});
