import type { Plugin, World } from "@dylanebert/shallot";
import { drawLine, LinesPlugin } from "@dylanebert/shallot/extras";
import type { Point2 } from "../fields/geometry";
import type { Vec3 } from "../picking";
import { look, type PanelData } from "../protocol";
import { shownAt } from "../view/between";
import { drapedLine, groundAt, groundMap, postSize } from "../view/ground";

/** Shows where vehicles are going: their paths on the map here, and labels and a list in `../ui-paths`. The console's `paths` turns it on. */
export const PathDebug = {
    create: () => ({ enabled: false }),
};

export type Path = PanelData<"paths">[number];
export type PathStep = Path["steps"][number];

/** Path colors, one per vehicle in turn. */
const COLORS = [0x5fd0ff, 0xffc94d, 0xc792ea, 0x7be38b, 0xff9f68, 0xff8fc7];
/** Reversing legs, whoever drives them. */
const REVERSE = 0xff4d3d;

/** A vehicle's path color, by its place among the paths. */
export const pathColor = (place: number): number => COLORS[place % COLORS.length]!;

/** The top of the post drawn at a waypoint, where its label goes. */
export const postTop = (world: World, [x, z]: Point2, current: boolean): Vec3 => [x, groundAt(world, x, z) + postSize(world) * (current ? 2 : 1), z];

/** Draw every vehicle's remaining path: a line on the ground and a post at each waypoint, a tall one at the next. */
export function drawPaths(world: World): void {
    const map = groundMap(world);
    if (!map) return;
    for (const [i, { id, ahead }] of (look(world, "routes") ?? []).entries()) {
        let from = ahead.length ? shownAt(world, id) : null;
        for (let k = 0; k < ahead.length; k += 3) {
            const at: Point2 = [ahead[k]!, ahead[k + 1]!];
            const current = k === 0;
            const shade = ahead[k + 2] ? REVERSE : pathColor(i);
            if (from) drapedLine(world, map, from, at, shade, current ? 5 : 2.5);
            const top = postTop(world, at, current);
            drawLine(world, [top[0], groundAt(world, ...at), top[2]], top, shade, { width: current ? 5 : 2.5, depthBias: -0.02 });
            from = at;
        }
    }
}

export const PathDebugPlugin: Plugin = {
    name: "PathDebug",
    dependencies: [LinesPlugin],
    systems: [
        {
            name: "PathDebug/Draw",
            update(world) {
                if (world.resource(PathDebug).enabled) drawPaths(world);
            },
        },
    ],
};
