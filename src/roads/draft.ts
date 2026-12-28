import type { World } from "@dylanebert/shallot";
import { build } from "../drawing";
import type { Point2 } from "../fields/geometry";
import type { Vec3 } from "../picking";
import { groundNow, landProblem, pieceProblem, planGraph } from "../protocol/fits";
import { heightAt, type Heightmap } from "../terrain";
import { joinPieces, type Piece, splitAtWater } from "./crossing";
import { arcTo, bendVia, type Curve, directionTo, type RoadShape, straight } from "./curve";
import { ROAD_TYPES, type RoadGraph, type RoadType } from "./graph";

/** A clicked point of the road being drawn. */
export interface DraftPoint {
    at: Point2;
    /** centerline from the point before, both ends included; empty for the first point */
    path: Point2[];
    /** the same, cut into road and bridges */
    pieces: Piece[];
    /** unit direction the road arrives in, which a curve can flow on from; null where there is none */
    direction: Point2 | null;
}

/** The road being drawn. */
export const RoadDraft = {
    create: () => ({
        /** its type, or null when none is drawn */
        drafting: null as RoadType | null,
        /** how the next stretch is drawn */
        shape: "straight" as RoadShape,
        draft: [] as DraftPoint[],
        /** where the curve being drawn bends, once chosen */
        bend: null as Point2 | null,
        /** terrain point under the cursor, or null */
        cursor: null as Vec3 | null,
        /** why the last point or road was refused */
        message: "",
        lastClick: { time: -1, x: 0, z: 0 },
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

export function startRoad(world: World, type: RoadType): void {
    const state = world.resource(RoadDraft);
    state.drafting = type;
    state.draft = [];
    state.bend = null;
    state.message = "";
    state.version++;
}

export function cancelRoad(world: World): void {
    const state = world.resource(RoadDraft);
    state.drafting = null;
    clearDraft(world);
}

/**
 * Where a point placed at (x, z) lands: snapped onto a nearby road node or road, so roads join. Returns the
 * point and whether it snapped.
 */
export function snapRoadPoint(world: World, x: number, z: number): { at: Point2; snapped: boolean } {
    const state = world.resource(RoadDraft);
    const radius = ROAD_TYPES[state.drafting ?? "dirt-road"].width;
    const graph = planGraph(world);
    const hit = graph.snap(x, z, radius);
    if (!hit) return { at: [x, z], snapped: false };
    if ("node" in hit) {
        const node = graph.node(hit.node);
        return { at: [node.x, node.z], snapped: true };
    }
    return { at: hit.at, snapped: true };
}

/** Whether the next click sets where a curve bends, rather than a point the road goes through. */
export function choosingBend(world: World): boolean {
    const { shape, draft, bend } = world.resource(RoadDraft);
    return shape === "curved" && draft.length > 0 && !bend;
}

/** Where a curve's bend placed at (x, z) lands: in line with the road so far when nearly so, so it flows on. */
export function snapBend(world: World, x: number, z: number): { at: Point2; snapped: boolean } {
    const { draft, drafting } = world.resource(RoadDraft);
    const last = draft[draft.length - 1];
    if (last?.direction) {
        const [dx, dz] = last.direction;
        const along = (x - last.at[0]) * dx + (z - last.at[1]) * dz;
        const aside = Math.abs((x - last.at[0]) * dz - (z - last.at[1]) * dx);
        if (along > 0 && aside < Math.max(ROAD_TYPES[drafting ?? "dirt-road"].width / 2, along * 0.12))
            return { at: [last.at[0] + dx * along, last.at[1] + dz * along], snapped: true };
    }
    return { at: [x, z], snapped: false };
}

/** The way a road ending at a point runs out of it, so a new one can flow on; null anywhere else. */
function directionOut(graph: RoadGraph, [x, z]: Point2): Point2 | null {
    for (const node of graph.nodes.values()) {
        if (Math.hypot(node.x - x, node.z - z) > 1e-6) continue;
        const [edge, ...others] = graph.edgesAt(node.id);
        if (!edge || others.length > 0) return null;
        const from = graph.node(edge.a === node.id ? edge.b : edge.a);
        return directionTo([from.x, from.z], [node.x, node.z]);
    }
    return null;
}

/** The next stretch of the road being drawn, if (x, z) were clicked: its end, its curve, and why it can't be built. */
export interface Leg {
    at: Point2;
    snapped: boolean;
    /** null for the first point */
    curve: Curve | null;
    /** the curve cut into road and bridges; empty where it can't be built */
    pieces: Piece[];
    problem: string;
}

export function planLeg(world: World, map: Heightmap, x: number, z: number, shape = world.resource(RoadDraft).shape): Leg {
    const state = world.resource(RoadDraft);
    const { at, snapped } = snapRoadPoint(world, x, z);
    const leg: Leg = { at, snapped, curve: null, pieces: [], problem: "" };
    const last = state.draft[state.draft.length - 1];
    if (heightAt(map, at[0], at[1]) < 0) leg.problem = last ? "Go on to dry land on the other side to build a bridge" : "A road has to start on dry land";
    if (!last) {
        leg.problem ||= landProblem(world, [at], false, planGraph(world));
        return leg;
    }
    if (shape === "curved" && state.bend) leg.curve = bendVia(last.at, state.bend, at);
    else if (shape === "smooth" && last.direction) leg.curve = arcTo(last.at, last.direction, at);
    else leg.curve = straight(last.at, at);
    if (leg.problem) return leg;
    if (!leg.curve) {
        leg.problem = "That is too far back to curve to";
        return leg;
    }
    const { path, radius } = leg.curve;
    const half = map.settings.size / 2;
    if (radius < ROAD_TYPES[state.drafting ?? "dirt-road"].width) leg.problem = "That curve is too tight";
    else if (path.some(([px, pz]) => Math.abs(px) > half || Math.abs(pz) > half)) leg.problem = "Roads can't leave the map";
    else {
        const { pieces, problem } = splitAtWater(map, path, between(path));
        leg.problem = problem || pieces.map((piece) => pieceProblem(world, piece)).find((p) => p) || "";
        if (!leg.problem) leg.pieces = pieces;
    }
    return leg;
}

/** The indexes of a path's points but its ends. */
const between = (path: readonly Point2[]) => new Set(path.slice(2).map((_, i) => i + 1));

/** Choose how the next stretch is drawn; the stretches drawn so far stay as they are. */
export function setRoadShape(world: World, shape: RoadShape): void {
    const state = world.resource(RoadDraft);
    state.shape = shape;
    state.bend = null;
    state.message = "";
    state.version++;
}

/** Drop the points drawn so far, keeping the tool. */
export function clearDraft(world: World): void {
    const state = world.resource(RoadDraft);
    state.draft = [];
    state.bend = null;
    state.message = "";
    state.version++;
}

/**
 * Add a point to the road being drawn, or set where its curve bends (see `choosingBend`). Refuses points in
 * water, water too wide or awkward for a bridge, and curves tighter than the road is wide.
 */
export function addRoadPoint(world: World, x: number, z: number, shape?: RoadShape): boolean {
    const state = world.resource(RoadDraft);
    const map = groundNow(world);
    if (!state.drafting || !map) return false;
    const last = state.draft[state.draft.length - 1];
    if (last && !shape && choosingBend(world)) {
        const { at } = snapBend(world, x, z);
        if (Math.hypot(last.at[0] - at[0], last.at[1] - at[1]) < 0.5) return false;
        state.bend = at;
        state.message = "";
        state.version++;
        return true;
    }
    const { at, curve, pieces, problem } = planLeg(world, map, x, z, shape);
    if (last && Math.hypot(last.at[0] - at[0], last.at[1] - at[1]) < 0.5) return false;
    state.message = problem;
    if (!problem) {
        state.draft.push({ at, path: curve?.path ?? [], pieces, direction: curve ? curve.direction : directionOut(planGraph(world), at) });
        state.bend = null;
    }
    state.version++;
    return !problem;
}

/** The road being drawn as it will be built, through the cursor unless it can't be there: roads, and bridges over water. */
export function draftPieces(world: World): Piece[] {
    const { draft, cursor } = world.resource(RoadDraft);
    const map = groundNow(world);
    const next = cursor && map && draft.length > 0 && !choosingBend(world) ? planLeg(world, map, cursor[0], cursor[2]).pieces : [];
    return joinPieces([...draft.flatMap(({ pieces }) => pieces), ...next]);
}

/** Take back the last click: a curve's bend, or the last point. */
export function undoRoadPoint(world: World): void {
    const state = world.resource(RoadDraft);
    if (!state.drafting || state.draft.length === 0) return;
    if (state.bend) state.bend = null;
    else state.draft.pop();
    state.message = "";
    state.version++;
}

/** Build the drawn road and the bridges on it, or plan them. Resolves to why it can't be, or "". The tool stays in hand, for the next road. */
export async function finishRoad(world: World): Promise<string> {
    const state = world.resource(RoadDraft);
    const { drafting, draft } = state;
    if (!drafting) return "";
    if (draft.length < 2) {
        state.message = "A road needs at least 2 points";
        state.version++;
        return state.message;
    }
    clearDraft(world);
    const next = state.draft;
    const problem = await build(world, { kind: "road", type: drafting, pieces: joinPieces(draft.flatMap((point) => point.pieces)) });
    // Unless the player is at the next one by now.
    if (state.draft === next && next.length === 0) {
        state.message = problem;
        state.version++;
    }
    return problem;
}

/** Length of the road being drawn, through the cursor, for the live readout. */
export function draftLength(world: World): number {
    const state = world.resource(RoadDraft);
    const map = groundNow(world);
    const paths = state.draft.map((point) => point.path);
    if (state.cursor && map && !choosingBend(world))
        paths.push(planLeg(world, map, state.cursor[0], state.cursor[2]).curve?.path ?? []);
    let sum = 0;
    for (const path of paths) for (let i = 1; i < path.length; i++) sum += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
    return sum;
}
