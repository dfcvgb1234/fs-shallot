import type { Plugin, World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import type { Point2 } from "../fields/geometry";
import { drawDeck } from "../roads/view";
import { type Heightmap, shownMap } from "../terrain";
import { drapedLine, post, postSize } from "../view/ground";
import { barrierOf, Planning, PlanningPlugin } from ".";
import { linesOf, type Work } from "./jobs";

const PLANNED = 0x5fb0ff;
const PROBLEM = 0xff6a5a;
const BUILDING = 0xf2a541;
const CLEARING = 0xe5533d;

/** Outline what is planned, and what is being built. */
function draw(world: World, map: Heightmap): void {
    const { active, items, projects } = world.resource(Planning);
    const height = postSize(world) * 0.6;
    const show = (work: Work, color: number) => {
        for (const { points, closed } of linesOf(work, (id) => barrierOf(world, id))) {
            for (let i = 0; i + 1 < points.length; i++) drapedLine(world, map, points[i]!, points[i + 1]!, color, 2);
            if (closed && points.length > 2) drapedLine(world, map, points.at(-1)!, points[0]!, color, 2);
            if (work.kind !== "road") for (const p of points) post(world, map, p, color, height, 2);
        }
        if (work.kind === "road" && work.bridge) drawDeck(world, map, work.points, work.type, color, 2);
        const stakes: Iterable<Point2> = work.kind === "clear" ? work.plants.values() : [];
        for (const p of stakes) post(world, map, p, CLEARING, height, 3);
    };
    for (const { work, structure } of projects) {
        show(work, BUILDING);
        if (structure) loop(world, map, structure.footprint(), BUILDING);
        if (work.kind === "planting") for (const { x, z } of work.plants) post(world, map, [x, z], BUILDING, height, 2);
    }
    if (!active) return;
    for (const { spec, problem, structure } of items) {
        if (spec.kind === "stroke" || spec.kind === "plant") continue;
        show(spec, problem ? PROBLEM : PLANNED);
        if (structure) loop(world, map, structure.footprint(), problem ? PROBLEM : PLANNED);
    }
}

function loop(world: World, map: Heightmap, points: readonly Point2[], color: number): void {
    for (const [i, p] of points.entries()) drapedLine(world, map, p, points[(i + 1) % points.length]!, color, 2);
}

export const PlanningViewPlugin: Plugin = {
    name: "PlanningView",
    dependencies: [PlanningPlugin, LinesPlugin],
    systems: [
        {
            name: "Planning/Draw",
            update(world) {
                const map = shownMap(world);
                if (map) draw(world, map);
            },
        },
    ],
};
