import { describe, expect, test } from "bun:test";
import { type Point2, pointInPolygon, polygonArea, selfIntersects } from "../fields/geometry";
import { roadNetworks } from "../map-debug";
import { deckHeight, RoadGraph, ROAD_TYPES } from "../roads/graph";
import { route } from "../roads/route";
import { DEFAULT_SETTINGS, generateHeightmap, heightAt, PRESETS } from "../terrain/generate";
import { layOut } from "./layout";
import { cut, inset, overlap } from "./polygons";
import { buildRoads, MAX_GRADE } from "./roads";

const square: Point2[] = [[0, 0], [100, 0], [100, 100], [0, 100]];

test("an outline is set in, cut in two, and told from one it only touches", () => {
    for (const loop of [square, [...square].reverse()]) {
        expect(polygonArea(inset(loop, 10)!)).toBeCloseTo(6400);
        const halves = cut(loop, [25, 50], [0, 1])!;
        expect(halves.map((h) => Math.round(polygonArea(h))).sort()).toEqual([2500, 7500]);
        expect(overlap(...halves)).toBe(false);
        expect(overlap(loop, halves[0])).toBe(true);
    }
    expect(inset(square, 60)).toBeNull();
    expect(cut(square, [200, 0], [0, 1])).toBeNull();
    // One moved along its own sides shares ground though no sides cross.
    expect(overlap(square, square.map(([x, z]): Point2 => [x + 30, z]))).toBe(true);
    expect(overlap(square, square.map(([x, z]): Point2 => [x + 100, z]))).toBe(false);
});

const cases = Object.keys(PRESETS).flatMap((preset) => [2048, 4096].flatMap((size) => [1, 1234, 77].map((seed) => [preset, size, seed] as const)));

describe.each(cases)("%s, %d m, seed %d", (preset, size, seed) => {
    const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS[preset], size, seed });
    const layout = layOut(map);
    const graph = new RoadGraph();
    buildRoads(graph, layout.roads);

    test("its roads hang together, stay dry and gentle, and cross water on bridges", () => {
        expect(roadNetworks(graph).count).toBe(1);
        let wet = 0;
        let steepest = 0;
        for (const { points, bridge } of layout.roads)
            for (let i = 1; i < points.length; i++) {
                const [a, b] = [points[i - 1]!, points[i]!];
                const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
                let before = heightAt(map, ...a);
                for (let s = 5; s < length; s += 5) {
                    const h = heightAt(map, a[0] + ((b[0] - a[0]) * s) / length, a[1] + ((b[1] - a[1]) * s) / length);
                    if (bridge) expect(deckHeight(bridge, s / length)).toBeGreaterThan(Math.max(0.9, h - 0.3));
                    else {
                        if (h <= 0) wet++;
                        steepest = Math.max(steepest, Math.abs(h - before) / 5);
                    }
                    before = h;
                }
            }
        expect(wet).toBe(0);
        expect(steepest).toBeLessThan(MAX_GRADE * 1.6);
    });

    test("it has markets beside the road, and land to buy that no road or other land lies on", () => {
        expect(layout.markets.length).toBeGreaterThan(0);
        for (const { drive, position } of layout.markets) {
            expect(graph.surfaceDistance(...drive[0]!)).toBeLessThan(0);
            expect(Math.hypot(drive[0]![0] - position[0], drive[0]![1] - position[1])).toBeLessThan(45);
        }
        const { parcels } = layout;
        expect(parcels.length).toBeGreaterThan(2);
        expect(Math.min(...parcels.map((p) => p.price))).toBeLessThan(150_000);
        for (const [i, { points, usable, price }] of parcels.entries()) {
            expect(selfIntersects(points)).toBe(false);
            expect(usable).toBeGreaterThan(20_000);
            expect(price).toBeGreaterThan(0);
            for (const other of parcels.slice(i + 1)) if (overlap(points, other.points)) throw new Error(`${i + 1} and ${other.id} overlap`);
            for (const { position } of layout.markets) expect(pointInPolygon(...position, points)).toBe(false);
            for (const p of points) expect(graph.surfaceDistance(...p)).toBeGreaterThan(-ROAD_TYPES["asphalt-road"].width);
        }
    });

    test("every piece of land has a way to a market, mostly by road", () => {
        const { drive } = layout.markets[0]!;
        for (const { points } of layout.parcels.filter((_, i) => i % 9 === 0)) {
            const way = route(graph, points[0]!, drive[1]!, 10, { preferRoads: true });
            let [x, z] = points[0]!;
            let off = 0;
            for (const p of way) {
                if (p.maxSpeed! < 5) off += Math.hypot(p.x - x, p.z - z);
                [x, z] = [p.x, p.z];
            }
            expect(off).toBeLessThan(700);
        }
    });
});

test("the same map gets the same countryside", () => {
    const map = generateHeightmap({ ...DEFAULT_SETTINGS, size: 2048, seed: 9 });
    expect(layOut(map)).toEqual(layOut(map));
});
