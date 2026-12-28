import type { Plugin, World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import type { Point2 } from "../fields/geometry";
import { latest } from "../protocol";
import type { Heightmap } from "../terrain";
import { drapedLine, groundMap, post, postSize } from "../view/ground";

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

function drawRoadNetwork(world: World, map: Heightmap): void {
    const network = latest(world, "network");
    if (!network) return;
    const color = (of: number) => NETWORK_COLORS[of % NETWORK_COLORS.length]!;
    for (const { from, to, of } of network.links) drapedLine(world, map, from, to, color(of), 4);
    const height = postSize(world);
    for (const { at, links, of } of network.nodes) {
        // Points along a bend are only a tick; junctions and dead ends stand out.
        if (links === 2) post(world, map, at, color(of), height * 0.4, 2);
        else post(world, map, at, links > 2 ? JUNCTION : DEAD_END, height, 5);
    }
}

function drawBounds(world: World, map: Heightmap): void {
    const loop = (points: readonly Point2[], color: number, width: number) =>
        points.forEach((p, i) => drapedLine(world, map, p, points[(i + 1) % points.length]!, color, width));
    for (const { footprint, keepOut, rounding, yard } of latest(world, "bounds")?.buildings ?? []) {
        loop(footprint, FOOTPRINT, 2);
        loop(keepOut, KEEP_OUT, 3);
        for (const corner of rounding) post(world, map, corner, ROUNDING, postSize(world) * 0.6, 3);
        loop(yard, YARD, 2);
    }
}

export const MapDebugPlugin: Plugin = {
    name: "MapDebug",
    dependencies: [LinesPlugin],
    systems: [
        {
            name: "MapDebug/Draw",
            update(world) {
                const { roads, bounds } = world.resource(MapDebug);
                const map = roads || bounds ? groundMap(world) : null;
                if (!map) return;
                if (roads) drawRoadNetwork(world, map);
                if (bounds) drawBounds(world, map);
            },
        },
    ],
};
