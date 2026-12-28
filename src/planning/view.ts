import type { Plugin, World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { latest } from "../protocol";
import { drawDeck } from "../roads/view";
import type { Heightmap } from "../terrain";
import { drapedLine, groundMap, post, postSize } from "../view/ground";

const COLORS = { planned: 0x5fb0ff, problem: 0xff6a5a, building: 0xf2a541 };
const CLEARING = 0xe5533d;

/** Outline what is planned, and what is being built. */
function draw(world: World, map: Heightmap): void {
    const height = postSize(world) * 0.6;
    for (const { state, lines, posts, stakes, bridge } of latest(world, "planMap")?.outlines ?? []) {
        const color = COLORS[state];
        for (const { points, closed } of lines) {
            for (let i = 0; i + 1 < points.length; i++) drapedLine(world, map, points[i]!, points[i + 1]!, color, 2);
            if (closed && points.length > 2) drapedLine(world, map, points.at(-1)!, points[0]!, color, 2);
        }
        for (const p of posts) post(world, map, p, color, height, 2);
        for (const p of stakes) post(world, map, p, CLEARING, height, 3);
        if (bridge) drawDeck(world, map, bridge.points, bridge.type, color, 2);
    }
}

export const PlanningViewPlugin: Plugin = {
    name: "PlanningView",
    dependencies: [LinesPlugin],
    systems: [
        {
            name: "Planning/Draw",
            update(world) {
                const map = groundMap(world);
                if (map) draw(world, map);
            },
        },
    ],
};
