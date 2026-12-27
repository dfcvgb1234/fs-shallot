import { type Grain, GRAINS } from "../fields/crop-types";
import type { Point2 } from "../fields/geometry";
import { type RoadGraph } from "../roads/graph";
import { type Heightmap, heightAt, startPoint } from "../terrain/generate";
import type { PublicRoad } from "./roads";

/** A market that comes with the map. */
export interface MarketSite {
    name: string;
    position: Point2;
    heading: number;
    /** what it usually pays for each grain, as a share of the usual price */
    pays: Record<Grain, number>;
    /** its way in from the road */
    drive: Point2[];
}

const PLACES = ["Ashby", "Brookfield", "Coldharbour", "Dunmore", "Elmstead", "Fairhaven", "Greystone", "Hollins", "Kingsford", "Larkhill", "Marlow", "Northcote", "Oakridge", "Penwick", "Ravensby", "Stonebridge", "Thornbury", "Westerby"];

/** Width and depth of a market, and the yard in front of it (see ../structures/market). */
const [WIDTH, DEPTH, YARD] = [18, 11, 24];
/** Meters from the middle of the road to the middle of the market: its yard lies between. */
const BACK = 4 + YARD + DEPTH / 2 + 3;
const COUNTS: Record<number, number> = { 1024: 2, 2048: 3, 4096: 4, 8192: 6 };

export function layMarkets(map: Heightmap, graph: RoadGraph, roads: readonly PublicRoad[], random: () => number): MarketSite[] {
    /** Whether a market can stand and be driven up to there: dry, level, and clear of every road. */
    const fits = ({ position, heading, drive: [from, to] }: { position: Point2; heading: number; drive: Point2[] }): boolean => {
        const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
        const at = (x: number, z: number): Point2 => [position[0] + x * cos + z * sin, position[1] - x * sin + z * cos];
        const heights = (points: Point2[]) => points.map((p) => heightAt(map, ...p));
        const grid = (x0: number, x1: number, z0: number, z1: number) =>
            [0, 0.25, 0.5, 0.75, 1].flatMap((u) => [0, 0.25, 0.5, 0.75, 1].map((v) => at(x0 + (x1 - x0) * u, z0 + (z1 - z0) * v)));
        const under = heights(grid(-WIDTH / 2, WIDTH / 2, -DEPTH / 2, DEPTH / 2));
        const yard = heights(grid(-WIDTH / 2, WIDTH / 2, DEPTH / 2, DEPTH / 2 + YARD));
        const spread = (list: number[]) => Math.max(...list) - Math.min(...list);
        if (Math.min(...under, ...yard) < 1.2 || spread(under) > 1.2 || spread([...under, ...yard]) > 3) return false;
        // Its drive, a few meters at a time.
        const way = heights(Array.from({ length: 11 }, (_, i): Point2 => [from![0] + ((to![0] - from![0]) * i) / 10, from![1] + ((to![1] - from![1]) * i) / 10]));
        if (way.some((h, i) => i > 0 && Math.abs(h - way[i - 1]!) > 0.45)) return false;
        return [at(-WIDTH / 2, -DEPTH / 2), at(WIDTH / 2, -DEPTH / 2), at(0, 0), at(-WIDTH / 2, DEPTH / 2), at(WIDTH / 2, DEPTH / 2)].every((p) => graph.surfaceDistance(...p) > 12);
    };
    const half = map.settings.size / 2 - 40;
    let spots: { position: Point2; heading: number; drive: Point2[]; main: boolean }[] = [];
    for (const { type, points, bridge } of roads) {
        if (bridge) continue;
        for (let i = 0; i + 1 < points.length; i++) {
            const [a, b] = [points[i]!, points[i + 1]!];
            const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
            for (let s = 40; s < length - 40; s += 40) {
                const [dx, dz] = [(b[0] - a[0]) / length, (b[1] - a[1]) / length];
                const road: Point2 = [a[0] + dx * s, a[1] + dz * s];
                for (const side of [-1, 1]) {
                    const out: Point2 = [-dz * side, dx * side];
                    const position: Point2 = [road[0] + out[0] * BACK, road[1] + out[1] * BACK];
                    if (Math.max(Math.abs(position[0]), Math.abs(position[1])) > half) continue;
                    // The front looks back at the road.
                    const heading = Math.atan2(-out[0], -out[1]);
                    const drive: Point2[] = [road, [road[0] + out[0] * (BACK - DEPTH / 2 - 4), road[1] + out[1] * (BACK - DEPTH / 2 - 4)]];
                    spots.push({ position, heading, drive, main: type === "asphalt-road" });
                }
            }
        }
    }
    const names = [...PLACES];
    const found: MarketSite[] = [];
    const start = startPoint(map);
    // The first near where the map is looked at first, the others as far apart as they can be.
    const want = COUNTS[map.settings.size] ?? 4;
    while (found.length < want && spots.length) {
        const apart = ([x, z]: Point2) => Math.min(...found.map(({ position: p }) => Math.hypot(p[0] - x, p[1] - z)));
        const score = (spot: (typeof spots)[number]) =>
            found.length ? apart(spot.position) * (spot.main ? 1.3 : 1) : -Math.hypot(spot.position[0] - start[0], spot.position[1] - start[1]) * (spot.main ? 1 : 1.5);
        spots = spots.map((spot) => ({ spot, score: score(spot) })).sort((p, q) => q.score - p.score).map(({ spot }) => spot);
        const at = spots.findIndex((spot) => fits(spot));
        if (at < 0) break;
        const spot = spots[at]!;
        // The rest would stand next door.
        if (found.length && apart(spot.position) < 350) break;
        spots = spots.slice(at + 1);
        const [name] = names.splice(Math.floor(random() * names.length), 1);
        const pays = Object.fromEntries(GRAINS.map((grain) => [grain, 0.8 + random() * 0.4])) as Record<Grain, number>;
        found.push({ name: `${name} market`, position: spot.position, heading: spot.heading, drive: spot.drive, pays });
    }
    return found;
}
