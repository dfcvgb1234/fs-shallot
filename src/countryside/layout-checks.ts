import { describe, expect, test } from "bun:test";
import { bounds, cellsInside, type Point2, pointInPolygon, polygonArea, rowSpans, selfIntersects } from "../fields/geometry";
import { roadNetworks } from "../roads/networks";
import { closestOnPolygon, closestOnSegment, deckHeight, RoadGraph, ROAD_TYPES } from "../roads/graph";
import { route } from "../roads/route";
import { DEFAULT_SETTINGS, generateHeightmap, heightAt, PRESETS } from "../terrain/generate";
import { layOut } from "./layout";
import { farmable, MARKET_LOT, VERGE } from "./parcels";
import { buildRoads, MAX_GRADE } from "./roads";

/** Meters by which outlines may miss each other: less than the seam the build tools bridge. */
const SLACK = 1;
const nearest = (x: number, z: number, points: readonly Point2[]) => closestOnPolygon(x, z, points).distance;

/** Two sizes of a kind of map, three of each. */
export const casesOf = (presets: readonly string[]) => presets.flatMap((preset) => [2048, 4096].flatMap((size) => [1, 1234, 77].map((seed) => [preset, size, seed] as const)));

/** What has to be true of the countryside of any map, on a few of each kind. */
export function checkLayouts(cases: readonly (readonly [preset: string, size: number, seed: number])[]): void {
    describe.each([...cases])("%s, %d m, seed %d", (preset, size, seed) => {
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
            const good = parcels.filter(farmable);
            expect(good.length).toBeGreaterThan(2);
            expect(Math.min(...good.map((p) => p.price))).toBeLessThan(150_000);
            for (const { points, price } of parcels) {
                expect(selfIntersects(points)).toBe(false);
                expect(price).toBeGreaterThanOrEqual(500);
                for (const { position } of layout.markets) expect(pointInPolygon(...position, points)).toBe(false);
                for (const p of points) expect(graph.surfaceDistance(...p)).toBeGreaterThan(-ROAD_TYPES["asphalt-road"].width);
            }
        });

        test("all dry ground but the roads and the markets is part of one piece of land", () => {
            const lines = [...graph.edges.values()].map((e) => [graph.node(e.a), graph.node(e.b)] as const);
            const count = 401;
            const at = (n: number) => ((n + 0.5) / count - 0.5) * (size - 8);
            const index = (v: number) => (v / (size - 8) + 0.5) * count - 0.5;
            const on: number[][] = Array.from({ length: count * count }, () => []);
            for (const [n, { points }] of layout.parcels.entries()) {
                const [, z0, , z1] = bounds(points);
                for (let j = Math.max(0, Math.ceil(index(z0))); j <= Math.min(count - 1, index(z1)); j++)
                    for (const [from, to] of rowSpans(points, at(j))) for (let i = Math.max(0, Math.ceil(index(from))); i <= Math.min(count - 1, index(to)); i++) on[j * count + i]!.push(n);
            }
            const missed: string[] = [];
            for (const [k, owners] of on.entries()) {
                const [x, z] = [at(k % count), at(Math.floor(k / count))];
                if (owners.length === 1) continue;
                if (owners.length > 1) {
                    if (owners.filter((n) => nearest(x, z, layout.parcels[n]!.points) > SLACK).length > 1) missed.push(`${x},${z} is in ${owners}`);
                    continue;
                }
                if (heightAt(map, x, z) <= 0) continue;
                // A tight corner between two roads is all verge.
                if (lines.some(([a, b]) => Math.abs(a.x + b.x - 2 * x) < Math.abs(a.x - b.x) + 40 && closestOnSegment(x, z, a, b).distance < VERGE + 3)) continue;
                if (layout.markets.some(({ position: [mx, mz] }) => Math.hypot(x - mx, z - mz) < Math.hypot(MARKET_LOT.side, 45))) continue;
                if (!layout.parcels.some(({ points }) => nearest(x, z, points) < SLACK)) missed.push(`${x},${z}`);
            }
            expect(missed).toEqual([]);
        });

        test("the fields there is room for stay on their land and out of the water", () => {
            const fields = layout.parcels.filter((p) => p.field);
            expect(fields.length).toBeGreaterThan(layout.parcels.filter(farmable).length * 0.7);
            for (const { id, points, field } of fields) {
                expect(selfIntersects(field!)).toBe(false);
                expect(polygonArea(field!)).toBeGreaterThan(19_000);
                field!.forEach((a, i) => {
                    const b = field![(i + 1) % field!.length]!;
                    const steps = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3);
                    for (let s = 0; s < steps; s++) {
                        const p: Point2 = [a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps];
                        if (!pointInPolygon(...p, points) || nearest(...p, points) < 2.5) throw new Error(`the field on ${id} leaves it at ${p}`);
                    }
                });
                const wet = cellsInside(field!, map).filter((k) => map.heights[k]! <= 0);
                expect(wet).toEqual([]);
            }
        });

        test("land along the roads has a way to a market, mostly by road", () => {
            const { drive } = layout.markets[0]!;
            for (const { points } of layout.parcels.filter((p) => p.byRoad && farmable(p)).filter((_, i) => i % 9 === 0)) {
                const from = points.reduce((a, b) => (graph.surfaceDistance(...b) < graph.surfaceDistance(...a) ? b : a));
                const way = route(graph, from, drive[1]!, 10, { preferRoads: true });
                let [x, z] = from;
                let off = 0;
                for (const p of way) {
                    if (p.maxSpeed! < 5) off += Math.hypot(p.x - x, p.z - z);
                    [x, z] = [p.x, p.z];
                }
                expect(off).toBeLessThan(700);
            }
        });
    });
}
