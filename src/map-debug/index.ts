import type { Plugin, World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { drapedLine, post, postSize } from "../fields/outline";
import type { Point2 } from "../fields/geometry";
import { type RoadGraph, Roads, RoadsPlugin } from "../roads";
import { CLEARANCE, CORNER, Structures, StructuresPlugin } from "../structures";
import { type Heightmap, Terrain } from "../terrain";

/** What route finding works with, drawn on the map. The console's `roads` and `bounds` turn these on. */
export const MapDebug = {
    create: () => ({ roads: false, bounds: false }),
};

/** One color per network of joined roads, in turn: vehicles can't drive by road from one color to another. */
const NETWORK_COLORS = [0x5fd0ff, 0xffc94d, 0xc792ea, 0x7be38b, 0xff9f68, 0xff8fc7];
const JUNCTION = 0xffffff;
const DEAD_END = 0xff4d3d;

const FOOTPRINT = 0xffffff;
const KEEP_OUT = 0xff4d3d;
const ROUNDING = 0xffc94d;
const YARD = 0x5fd0ff;

/** How the road network hangs together. */
export interface Networks {
    /** which network each node is in, from 0 */
    of: Map<number, number>;
    count: number;
    /** how many links meet at each node */
    links: Map<number, number>;
}

export function roadNetworks(graph: RoadGraph): Networks {
    const next = new Map<number, number[]>([...graph.nodes.keys()].map((id) => [id, []]));
    for (const { a, b } of graph.edges.values()) {
        next.get(a)!.push(b);
        next.get(b)!.push(a);
    }
    const of = new Map<number, number>();
    let count = 0;
    for (const start of next.keys()) {
        if (of.has(start)) continue;
        const open = [start];
        of.set(start, count);
        for (let node = open.pop(); node !== undefined; node = open.pop())
            for (const other of next.get(node)!) {
                if (of.has(other)) continue;
                of.set(other, count);
                open.push(other);
            }
        count++;
    }
    return { of, count, links: new Map([...next].map(([id, to]) => [id, to.length])) };
}

function drawRoadNetwork(world: World, map: Heightmap): void {
    const { graph } = world.resource(Roads);
    const { of, links } = roadNetworks(graph);
    for (const edge of graph.edges.values()) {
        const [a, b] = [graph.node(edge.a), graph.node(edge.b)];
        drapedLine(world, map, [a.x, a.z], [b.x, b.z], NETWORK_COLORS[of.get(edge.a)! % NETWORK_COLORS.length]!, 4);
    }
    const height = postSize(world);
    for (const { id, x, z } of graph.nodes.values()) {
        const count = links.get(id)!;
        // Points along a bend are only a tick; junctions and dead ends stand out.
        if (count === 2) post(world, map, [x, z], NETWORK_COLORS[of.get(id)! % NETWORK_COLORS.length]!, height * 0.4, 2);
        else post(world, map, [x, z], count > 2 ? JUNCTION : DEAD_END, height, 5);
    }
}

function drawBounds(world: World, map: Heightmap): void {
    const loop = (points: readonly Point2[], color: number, width: number) =>
        points.forEach((p, i) => drapedLine(world, map, p, points[(i + 1) % points.length]!, color, width));
    for (const structure of world.resource(Structures).list) {
        loop(structure.footprint(), FOOTPRINT, 2);
        loop(structure.footprint(CLEARANCE), KEEP_OUT, 3);
        for (const corner of structure.footprint(CORNER)) post(world, map, corner, ROUNDING, postSize(world) * 0.6, 3);
        const { width, depth, yard } = structure;
        if (yard > 0) {
            const [side, front] = [width / 2, depth / 2];
            loop([[-side, front], [side, front], [side, front + yard], [-side, front + yard]].map(([x, z]) => structure.toWorld(x!, z!)), YARD, 2);
        }
    }
}

export const MapDebugPlugin: Plugin = {
    name: "MapDebug",
    dependencies: [RoadsPlugin, StructuresPlugin, LinesPlugin],
    systems: [
        {
            name: "MapDebug/Draw",
            update(world) {
                const { roads, bounds } = world.resource(MapDebug);
                const { map } = world.resource(Terrain);
                if (!map) return;
                if (roads) drawRoadNetwork(world, map);
                if (bounds) drawBounds(world, map);
            },
        },
    ],
};
