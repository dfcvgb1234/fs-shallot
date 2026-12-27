import { landPrice } from "../economy/prices";
import { bounds, center, type Point2, pointInPolygon, polygonArea } from "../fields/geometry";
import { closestOnSegment, type RoadGraph } from "../roads/graph";
import { type Heightmap, RESOLUTION } from "../terrain/generate";
import type { Perlin } from "../terrain/noise";
import { fertility, slopeAt, soilAt } from "../terrain/soil";
import type { MarketSite } from "./markets";
import { blocks, cut, inset, longAxis, overlap, simplifyLoop } from "./polygons";

/** Meters a parcel keeps from the middle of the road it lies along. */
const VERGE = 9;
/** Smallest and largest parcel the blocks are cut into, in m²; one may come out up to half as large again. */
const [SMALL, LARGE] = [75_000, 150_000];
/** Least share of a parcel, and least m² of it, that can be farmed for it to be worth anything to anyone. */
const [MIN_SHARE, MIN_USABLE] = [0.4, 25_000];
/** Meters either side of a market that go with it. */
const MARKET_LOT = 24;
/** Steepest ground that counts as usable, as rise over run: 8°. */
const USABLE_SLOPE = Math.tan((8 * Math.PI) / 180);

/** A piece of land that can be owned. */
export interface Parcel {
    id: number;
    points: Point2[];
    /** m² of it that can be farmed */
    usable: number;
    /** euros it is worth */
    price: number;
}

/** What can be farmed of an outline, in m², and what it is worth. */
export function assess(map: Heightmap, noise: Perlin, points: readonly Point2[]): { usable: number; price: number } {
    const { size, beachHeight, rockLine } = map.settings;
    const [x0, z0, x1, z1] = bounds(points);
    // Every fourth sample of the heightmap in each direction, or about 16 m, is plenty for land this large.
    const cell = size / (RESOLUTION - 1);
    const stride = Math.max(1, Math.round(16 / cell));
    const index = (v: number) => Math.max(0, Math.min(RESOLUTION - 1, Math.ceil((v + size / 2) / cell)));
    let all = 0;
    let good = 0;
    let worth = 0;
    for (let j = index(z0); j <= index(z1); j += stride)
        for (let i = index(x0); i <= index(x1); i += stride) {
            if (!pointInPolygon(i * cell - size / 2, j * cell - size / 2, points)) continue;
            all++;
            const k = j * RESOLUTION + i;
            const h = map.heights[k]!;
            if (h <= beachHeight || h >= rockLine || slopeAt(map, k) >= USABLE_SLOPE) continue;
            good++;
            worth += fertility(soilAt(map, noise, k));
        }
    if (!all || !good) return { usable: 0, price: 0 };
    const area = polygonArea(points);
    const usable = (area * good) / all;
    return { usable, price: landPrice(usable, area, worth / good) };
}

/** Cut a block across its length until its pieces are the size of a parcel. */
function split(block: Point2[], random: () => number): Point2[][] {
    const target = SMALL + random() * (LARGE - SMALL);
    if (polygonArea(block) < target * 1.5) return [block];
    const { direction, length, middle } = longAxis(block);
    const parts = Math.max(2, Math.round(polygonArea(block) / target));
    // Even pieces: a block for three is cut a third of the way along.
    const off = (Math.floor(parts / 2) / parts - 0.5) * length;
    const at: Point2 = [middle[0] + direction[0] * off, middle[1] + direction[1] * off];
    const halves = cut(block, at, [-direction[1], direction[0]]);
    // A sliver is not worth cutting off.
    if (!halves || Math.min(...halves.map(polygonArea)) < SMALL * 0.35) return [block];
    return halves.flatMap((half) => split(half, random));
}

/** Leave the ground a market stands on, from the road to the back of the block, out of the pieces of land. */
function leaveOut(pieces: Point2[][], { position, heading }: MarketSite): Point2[][] {
    const along: Point2 = [Math.cos(heading), -Math.sin(heading)];
    const away: Point2 = [Math.sin(heading), Math.cos(heading)];
    let rest = pieces;
    for (const side of [-1, 1]) {
        const at: Point2 = [position[0] + along[0] * side * MARKET_LOT, position[1] + along[1] * side * MARKET_LOT];
        rest = rest.flatMap((piece) => (pointInPolygon(...position, piece) ? (cut(piece, at, away) ?? [piece]) : [piece]));
    }
    return rest.filter((piece) => !pointInPolygon(...position, piece));
}

/**
 * Everything of a map that can be owned: the blocks between the roads cut up, and along roads that close nothing in,
 * plots beside them. What is mostly water, rock or steep is left wild.
 */
export function layParcels(map: Heightmap, noise: Perlin, graph: RoadGraph, markets: readonly MarketSite[], random: () => number): Parcel[] {
    const lines = [...graph.edges.values()].map((edge) => [graph.node(edge.a), graph.node(edge.b)] as const);
    /** Whether a road runs through an outline: a dead end, or one that comes close. */
    const crossed = (points: readonly Point2[]) => {
        const [x0, z0, x1, z1] = bounds(points);
        return lines.some(([a, b]) => {
            if (Math.max(a.x, b.x) < x0 || Math.min(a.x, b.x) > x1 || Math.max(a.z, b.z) < z0 || Math.min(a.z, b.z) > z1) return false;
            return pointInPolygon(a.x, a.z, points) || pointInPolygon(b.x, b.z, points) || overlap(points, [[a.x, a.z], [(a.x + b.x) / 2, (a.z + b.z) / 2], [b.x, b.z]]);
        });
    };
    const found: Parcel[] = [];
    const add = (points: Point2[]): boolean => {
        const area = polygonArea(points);
        if (area < SMALL * 0.35 || crossed(points)) return false;
        const { usable, price } = assess(map, noise, points);
        if (usable < MIN_USABLE || usable < area * MIN_SHARE) return false;
        found.push({ id: found.length + 1, points: points.map(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]), usable, price });
        return true;
    };
    for (const block of blocks(graph)) {
        const land = [1.5, 4, 8].map((tolerance) => inset(simplifyLoop(block, tolerance), VERGE + tolerance)).find((l) => l !== null);
        if (!land) continue;
        const pieces = markets.reduce(leaveOut, [land]);
        for (const piece of pieces) for (const part of split(piece, random)) add(part);
    }

    // Plots along the roads on the outside, and those that lead nowhere.
    const lots = markets.map(({ position: [x, z] }): Point2[] => [[x - 40, z - 40], [x + 40, z - 40], [x + 40, z + 40], [x - 40, z + 40]]);
    const edge = map.settings.size / 2 - 20;
    for (const road of graph.roads.values()) {
        if (road.bridge) continue;
        let gone = 0;
        let next = 60;
        for (let i = 0; i + 1 < road.points.length; i++) {
            const [a, b] = [road.points[i]!, road.points[i + 1]!];
            const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
            for (; next < gone + length; next += 90) {
                const t = (next - gone) / length;
                const at: Point2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
                const along: Point2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
                for (const side of [-1, 1]) {
                    const out: Point2 = [-along[1] * side, along[0] * side];
                    for (const [width, depth] of [[320, 340], [260, 280], [240, 200]] as const) {
                        const corner = (u: number, v: number): Point2 => [at[0] + along[0] * u + out[0] * v, at[1] + along[1] * u + out[1] * v];
                        // Set back a little further: the road may bend toward it.
                        const near = VERGE + 5;
                        const plot = [corner(-width / 2, near), corner(width / 2, near), corner(width / 2, near + depth), corner(-width / 2, near + depth)];
                        if (plot.some(([x, z]) => Math.max(Math.abs(x), Math.abs(z)) > edge)) continue;
                        const middle = center(plot);
                        const close = found.filter((p) => Math.hypot(p.points[0]![0] - middle[0], p.points[0]![1] - middle[1]) < 1500);
                        if (close.some((p) => overlap(p.points, plot)) || lots.some((lot) => overlap(lot, plot))) continue;
                        if (lines.some(([p, q]) => plot.some((c) => closestOnSegment(...c, p, q).distance < VERGE - 1))) continue;
                        if (add(plot)) break;
                    }
                }
            }
            gone += length;
        }
    }
    return found;
}

