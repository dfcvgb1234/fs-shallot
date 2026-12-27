import { landPrice } from "../economy/prices";
import { bounds, cellsInside, type Point2, pointInPolygon, polygonArea } from "../fields/geometry";
import { closestOnSegment, type RoadGraph, segmentIntersection } from "../roads/graph";
import { type Heightmap, RESOLUTION } from "../terrain/generate";
import type { Perlin } from "../terrain/noise";
import { fertility, slopeAt, soilAt } from "../terrain/soil";
import { fieldShape } from "./field-shape";
import type { MarketSite } from "./markets";
import { blocks, cut, longAxis } from "./polygons";
import { Raster, tidy } from "./trace";

/** Meters a parcel keeps from the middle of the road it lies along. */
export const VERGE = 10;
/** Smallest and largest parcel the blocks are cut into, in m²; one may come out up to half as large again. */
const [SMALL, LARGE] = [75_000, 150_000];
/** How many times larger a parcel is that is mostly wild. */
const WILD = 3;
/** Least share of a parcel, and least m² of it, that can be farmed for a farmer to want it. */
const [MIN_SHARE, MIN_USABLE] = [0.4, 25_000];
/** Meters either side of a market, and behind the middle of it, that go with it. */
export const MARKET_LOT = { side: 24, back: 14 };
/** Meters between the lines that cut up what no roads close in, and those left of the map outside every parcel. */
const [REACH, RIM] = [430, 2];
/** Smallest block worth keeping by itself, m². */
const LEAST = 30_000;
/** Meters between the points a block's outline is worked out on, and how far it may be simplified off it. */
const [CELL, TOLERANCE] = [4, 1.5];
/** Steepest ground that counts as usable, as rise over run: 8°. */
const USABLE_SLOPE = Math.tan((8 * Math.PI) / 180);

/** A piece of land that can be owned. */
export interface Parcel {
    id: number;
    points: Point2[];
    /** the outline of the field there is room for on it, or null */
    field: Point2[] | null;
    /** whether a public road runs along it */
    byRoad: boolean;
    /** m² of it that can be farmed */
    usable: number;
    /** euros it is worth */
    price: number;
}

/** Whether a farmer would want a parcel, rather than it being mostly wild. */
export const farmable = ({ points, usable }: Pick<Parcel, "points" | "usable">): boolean => usable >= MIN_USABLE && usable >= polygonArea(points) * MIN_SHARE;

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
    const area = polygonArea(points);
    const usable = all ? (area * good) / all : 0;
    // The smallest corner of rock still costs something.
    return { usable, price: Math.max(500, landPrice(usable, area, good ? worth / good : 0)) };
}

/** Whether any of an outline is above the water. */
function anyDry(map: Heightmap, points: readonly Point2[]): boolean {
    return cellsInside(points, map).some((k) => map.heights[k]! > 0);
}

/** The roads with lines added that close in the rest of the map. Returns which of its roads are only such lines, and which are the rim of the map. */
function closeIn(graph: RoadGraph, half: number, random: () => number): { net: RoadGraph; lines: Set<number>; rim: Set<number> } {
    const net = graph.clone();
    const ends = [...net.nodes.values()].filter(({ id }) => net.edgesAt(id).length === 1).map(({ id }) => id);
    const lines = new Set<number>();
    const rim = new Set<number>();
    const corners: Point2[] = [[-half, -half], [half, -half], [half, half], [-half, half]];
    corners.forEach((corner, i) => rim.add(net.addRoad([corner, corners[(i + 1) % 4]!], "dirt-path")));

    /** The first line in the way from a point, and how squarely it is met. */
    const ahead = (from: Point2, [dx, dz]: Point2, skip = 0): { at: Point2; square: number } | null => {
        const [a, b] = [{ x: from[0], z: from[1] }, { x: from[0] + dx * half * 3, z: from[1] + dz * half * 3 }];
        let best: { at: Point2; square: number } | null = null;
        let nearest = Infinity;
        for (const edge of net.edges.values()) {
            const [p, q] = [net.node(edge.a), net.node(edge.b)];
            const hit = edge.a === skip || edge.b === skip ? null : segmentIntersection(a, b, p, q);
            if (!hit || hit.s * half * 3 < 1 || hit.s >= nearest) continue;
            nearest = hit.s;
            const along = Math.abs((q.x - p.x) * dx + (q.z - p.z) * dz) / Math.hypot(q.x - p.x, q.z - p.z);
            best = { at: [a.x + (b.x - a.x) * hit.s, a.z + (b.z - a.z) * hit.s], square: net.bridgeOf(edge) ? 0 : 1 - along };
        }
        return best;
    };
    const line = (from: Point2, to: Point2) => {
        const id = net.addRoad([from, to], "dirt-path");
        if (id) lines.add(id);
    };
    // A road that leads nowhere is carried on, if that is not far.
    for (const id of ends) {
        const edge = net.edgesAt(id)[0];
        if (!edge) continue;
        const [end, before] = [net.node(id), net.node(edge.a === id ? edge.b : edge.a)];
        const length = Math.hypot(end.x - before.x, end.z - before.z);
        const hit = ahead([end.x, end.z], [(end.x - before.x) / length, (end.z - before.z) / length], id);
        if (hit && Math.hypot(hit.at[0] - end.x, hit.at[1] - end.z) < REACH * 1.5) line([end.x, end.z], hit.at);
    }
    // From the rim inward, as far as the first thing in the way.
    const count = Math.round((half * 2) / REACH);
    for (let n = 1; n < count; n++)
        for (const side of [0, 1, 2, 3]) {
            const out = side < 2 ? -half : half;
            const dir: Point2 = side % 2 ? [0, -Math.sign(out)] : [-Math.sign(out), 0];
            let best: { from: Point2; at: Point2; square: number } | null = null;
            for (let k = 0; k < 5; k++) {
                const v = -half + ((n + (random() - 0.5) * 0.5) / count) * half * 2;
                const from: Point2 = side % 2 ? [v, out] : [out, v];
                const hit = ahead(from, dir);
                if (hit && (!best || hit.square > best.square)) best = { from, ...hit };
            }
            if (best) line(best.from, best.at);
        }
    return { net, lines, rim };
}

/** Take out lines until no block is too small to be of use. */
function joinSmall(net: RoadGraph, lines: ReadonlySet<number>): number[][] {
    for (;;) {
        const loops = blocks(net);
        const between = new Map([...net.edges.values()].flatMap((edge) => [[`${edge.a}>${edge.b}`, edge], [`${edge.b}>${edge.a}`, edge]] as const));
        const sides = loops.flatMap((loop, i) => loop.map((id, n) => [between.get(`${id}>${loop[(n + 1) % loop.length]!}`)!.id, i] as const));
        const facing = new Map<number, number[]>();
        for (const [edge, i] of sides) facing.set(edge, [...(facing.get(edge) ?? []), i]);
        const joined = new Set<number>();
        for (const [i, loop] of loops.entries()) {
            const outline = loop.map((id): Point2 => [net.node(id).x, net.node(id).z]);
            if (polygonArea(outline) >= LEAST || joined.has(i)) continue;
            const shared = [...facing]
                .filter(([id, [a, b]]) => (a === i || b === i) && a !== b && b !== undefined && lines.has(net.edges.get(id)?.road ?? 0) && !joined.has(a!) && !joined.has(b))
                .map(([id]) => net.edges.get(id)!)
                .sort((a, b) => net.edgeLength(b) - net.edgeLength(a))[0];
            if (!shared) continue;
            for (const n of facing.get(shared.id)!) joined.add(n);
            net.edges.delete(shared.id);
        }
        if (!joined.size) return loops;
    }
}

/** The ground of a block that can be owned: up to the verges of the roads, and round the markets. */
function openGround(net: RoadGraph, loop: readonly number[], lines: ReadonlySet<number>, roads: readonly (readonly [Point2, Point2])[], markets: readonly MarketSite[]): Point2[][] {
    const outline = loop.map((id): Point2 => [net.node(id).x, net.node(id).z]);
    const box = bounds(outline);
    const raster = Raster.around(box, CELL);
    const far = VERGE + CELL * 3;
    raster.fill(outline, far, -far);
    const { values } = raster;
    const between = new Map([...net.edges.values()].map((edge) => [edge.a < edge.b ? `${edge.a}-${edge.b}` : `${edge.b}-${edge.a}`, edge.road]));
    /** the sides that aren't roads: the next parcel begins right behind them */
    const shared: [Point2, Point2][] = [];
    outline.forEach((a, n) => {
        const b = outline[(n + 1) % outline.length]!;
        const [p, q] = [loop[n]!, loop[(n + 1) % loop.length]!];
        if (lines.has(between.get(p < q ? `${p}-${q}` : `${q}-${p}`) ?? 0)) shared.push([a, b]);
        raster.near(a, b, far, (k, distance) => {
            if (Math.abs(values[k]!) > distance) values[k] = Math.sign(values[k]!) * distance;
        });
    });
    for (const [a, b] of roads) {
        if (Math.max(a[0], b[0]) < box[0] - far || Math.min(a[0], b[0]) > box[2] + far || Math.max(a[1], b[1]) < box[1] - far || Math.min(a[1], b[1]) > box[3] + far) continue;
        raster.near(a, b, far, (k, distance) => (values[k] = Math.min(values[k]!, distance - VERGE)));
    }
    for (const { position: [x, z], heading, drive } of markets) {
        const reach = 80;
        if (x < box[0] - reach || x > box[2] + reach || z < box[1] - reach || z > box[3] + reach) continue;
        const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
        const front = Math.hypot(drive[0]![0] - x, drive[0]![1] - z);
        for (let k = 0; k < values.length; k++) {
            const [dx, dz] = [raster.x(k % raster.across) - x, raster.z(Math.floor(k / raster.across)) - z];
            const [u, v] = [Math.abs(dx * cos - dz * sin) - MARKET_LOT.side, dx * sin + dz * cos];
            values[k] = Math.min(values[k]!, Math.max(u, -v - MARKET_LOT.back, v - front));
        }
    }
    return raster.trace().outer.map((traced) => {
        const points = tidy(traced, TOLERANCE, CELL);
        // Back onto the line it shares with the next one.
        for (const p of points)
            for (let turn = 0; turn < 4; turn++)
                for (const [a, b] of shared) {
                    const { at, distance } = closestOnSegment(...p, { x: a[0], z: a[1] }, { x: b[0], z: b[1] });
                    if (distance < TOLERANCE * 1.5) [p[0], p[1]] = at;
                }
        return points;
    });
}

/** Cut a block across its length until its pieces are the size of a parcel. */
function split(block: Point2[], assessed: (points: Point2[]) => { usable: number; price: number }, random: () => number): Point2[][] {
    const area = polygonArea(block);
    const wild = !farmable({ points: block, usable: assessed(block).usable });
    const target = (SMALL + random() * (LARGE - SMALL)) * (wild ? WILD : 1);
    if (area < target * 1.5) return [block];
    const { direction, length, width, middle } = longAxis(block);
    const parts = Math.max(2, Math.round(area / target));
    // Even pieces: a block for three is cut a third of the way along.
    const even = Math.floor(parts / 2) / parts - 0.5;
    const across: Point2 = [-direction[1], direction[0]];
    for (const [way, extent, over] of [[direction, length, across], [across, width, direction]] as const)
        for (const off of [even, even + 0.12, even - 0.12, even + 0.24, even - 0.24]) {
            const at: Point2 = [middle[0] + way[0] * off * extent, middle[1] + way[1] * off * extent];
            const halves = cut(block, at, over);
            // A sliver is not worth cutting off.
            if (halves && Math.min(...halves.map(polygonArea)) > SMALL * 0.35) return halves.flatMap((half) => split(half, assessed, random));
        }
    return [block];
}

/**
 * All of a map cut up into pieces that can be owned: the blocks between the roads, and what lies outside them,
 * mountains, lakesides and islands too. Only the roads, the markets and open water are nobody's.
 */
export function layParcels(map: Heightmap, noise: Perlin, graph: RoadGraph, markets: readonly MarketSite[], random: () => number): Parcel[] {
    if (graph.edges.size === 0) return [];
    const roads = [...graph.edges.values()].map(({ a, b }) => [[graph.node(a).x, graph.node(a).z], [graph.node(b).x, graph.node(b).z]] as [Point2, Point2]);
    const { net, lines, rim } = closeIn(graph, map.settings.size / 2 - RIM, random);
    const loops = joinSmall(net, lines);
    const open = new Set([...lines, ...rim]);
    const assessed = (points: Point2[]) => assess(map, noise, points);
    const alongRoad = (points: Point2[]) => {
        const [x0, z0, x1, z1] = bounds(points);
        const beside = roads.filter(([a, b]) => Math.max(a[0], b[0]) > x0 - 20 && Math.min(a[0], b[0]) < x1 + 20 && Math.max(a[1], b[1]) > z0 - 20 && Math.min(a[1], b[1]) < z1 + 20);
        return points.some((p) => beside.some(([a, b]) => closestOnSegment(...p, { x: a[0], z: a[1] }, { x: b[0], z: b[1] }).distance < VERGE + 5));
    };
    const found: Parcel[] = [];
    for (const loop of loops)
        for (const ground of openGround(net, loop, open, roads, markets))
            for (const piece of split(ground, assessed, random)) {
                if (polygonArea(piece) < 100 || !anyDry(map, piece)) continue;
                const points = piece.map(([x, z]): Point2 => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]);
                const parcel = { id: found.length + 1, points, field: null, byRoad: alongRoad(points), ...assessed(points) };
                found.push(farmable(parcel) ? { ...parcel, field: fieldShape(map, points) } : parcel);
            }
    return found;
}
