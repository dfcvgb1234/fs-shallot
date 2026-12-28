import type { Plugin, World } from "@dylanebert/shallot";
import { drawLine, LinesPlugin } from "@dylanebert/shallot/extras";
import type { Point2 } from "../fields/geometry";
import type { Vec3 } from "../picking";
import { heightAt, type Heightmap } from "../terrain";
import { Roads } from ".";
import { bridgeBetween, joinPieces } from "./crossing";
import { choosingBend, planLeg, RoadDraft, snapBend } from "./draft";
import { type Bridge, deckHeight, ROAD_TYPES, roadOutline, type RoadType } from "./graph";
import { drapedLine, groundMap, post, postSize } from "../view/ground";
import { syncBridges, warmBridges } from "./bridge-view";
import { picked, pointedAt } from "../selection";
import { ConnectPlugin } from "../protocol/local";

const HIGHLIGHT = 0xf2c14e;
const SNAPPED = 0x9be37a;
const REFUSED = 0xe5533d;
const CENTERLINE = 0xd8d2c4;

/** A closed loop draped over the terrain. */
function outline(world: World, map: Heightmap, loop: readonly Point2[], color: number, width: number): void {
    for (let i = 0; i + 1 < loop.length; i++) drapedLine(world, map, loop[i]!, loop[i + 1]!, color, width);
    if (loop.length > 2) drapedLine(world, map, loop[loop.length - 1]!, loop[0]!, color, width);
}

/** The edges of a bridge from the first of `points` to the last, up in the air where its deck is or will be, and posts down from it. */
export function drawDeck(world: World, map: Heightmap, points: readonly Point2[], type: RoadType, color: number, width: number, bridge?: Bridge): void {
    const [a, b] = [points[0]!, points.at(-1)!];
    const span = bridge ?? bridgeBetween(map, a, b);
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const half = ROAD_TYPES[type].width / 2;
    const [ox, oz] = [(-(b[1] - a[1]) / length) * half, ((b[0] - a[0]) / length) * half];
    const steps = Math.max(2, Math.ceil(length / 6));
    const at = (n: number, side: number): Vec3 => {
        const t = n / steps;
        return [a[0] + (b[0] - a[0]) * t + ox * side, deckHeight(span, t) + 0.15, a[1] + (b[1] - a[1]) * t + oz * side];
    };
    const line = (from: Vec3, to: Vec3, w: number) => drawLine(world, from, to, color, { width: w, depthBias: -0.02 });
    for (const end of [0, steps]) line(at(end, -1), at(end, 1), width);
    for (const side of [-1, 1])
        for (let n = 1; n <= steps; n++) {
            line(at(n - 1, side), at(n, side), width);
            const [x, y, z] = at(n, side);
            const ground = Math.max(0, heightAt(map, x, z));
            if (n < steps && y > ground) line([x, y, z], [x, ground, z], 1);
        }
}

export const RoadsViewPlugin: Plugin = {
    name: "RoadsView",
    dependencies: [ConnectPlugin, LinesPlugin],
    initialize: warmBridges,
    systems: [
        { name: "Roads/Bridges", update: (world) => syncBridges(world, world.resource(Roads).graph) },
        {
            name: "Roads/Draw",
            update(world) {
                const state = world.resource(RoadDraft);
                const map = groundMap(world);
                if (!map) return;
                const { graph } = world.resource(Roads);
                // Outline the selected or hovered road at its full width.
                const selected = picked(world, "road");
                for (const id of new Set([selected, pointedAt(world, "road")])) {
                    const road = graph.roads.get(id);
                    if (!road) continue;
                    if (road.bridge) {
                        drawDeck(world, map, road.points, road.type, HIGHLIGHT, id === selected ? 3 : 2, road.bridge);
                        continue;
                    }
                    const loop = roadOutline(road.points, ROAD_TYPES[road.type].width);
                    outline(world, map, loop, HIGHLIGHT, id === selected ? 3 : 2);
                }
                if (!state.drafting) return;
                const width = ROAD_TYPES[state.drafting].width;
                const postHeight = postSize(world);
                const pieces = state.draft.flatMap((point) => point.pieces);
                const last = state.draft[state.draft.length - 1];
                for (const { at } of state.draft) post(world, map, at, 0xffffff, postHeight, 3);
                let color = 0xffffff;
                if (state.cursor) {
                    const [x, , z] = state.cursor;
                    if (last && choosingBend(world)) {
                        // Only the direction so far: a guide to the bend, green when it carries the road straight on.
                        const { at, snapped } = snapBend(world, x, z);
                        drapedLine(world, map, last.at, at, snapped ? SNAPPED : HIGHLIGHT, 2);
                        post(world, map, at, snapped ? SNAPPED : HIGHLIGHT, postHeight * 0.7, 2);
                    } else {
                        const leg = planLeg(world, map, x, z);
                        if (last && state.bend) {
                            for (const end of [last.at, leg.at]) drapedLine(world, map, end, state.bend, HIGHLIGHT, 1);
                            post(world, map, state.bend, HIGHLIGHT, postHeight * 0.7, 2);
                        }
                        // Where it can't be built, all of it is shown as road, in red.
                        pieces.push(...(leg.pieces.length ? leg.pieces : [{ points: leg.curve?.path ?? [leg.at], curve: new Set<number>(), bridge: null }]));
                        color = leg.problem ? REFUSED : leg.snapped ? SNAPPED : 0xffffff;
                        post(world, map, leg.at, leg.snapped ? SNAPPED : HIGHLIGHT, postHeight * 0.7, leg.snapped ? 3 : 2);
                    }
                }
                // The road as it will be built, through the cursor: its edges, and a faint centerline.
                for (const { points, bridge } of joinPieces(pieces)) {
                    if (bridge) {
                        drawDeck(world, map, points, state.drafting, color, 3);
                        continue;
                    }
                    outline(world, map, roadOutline(points, width), color, 3);
                    for (let i = 0; i + 1 < points.length; i++) drapedLine(world, map, points[i]!, points[i + 1]!, CENTERLINE, 1);
                }
            },
        },
    ],
};
