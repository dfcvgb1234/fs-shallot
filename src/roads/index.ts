import type { Plugin, World } from "@dylanebert/shallot";
import { drawLine, LinesPlugin } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import { drapedLine, post, postSize } from "../fields";
import type { Point2 } from "../fields/geometry";
import type { Vec3 } from "../picking";
import { Intake, planned } from "../planning/intake";
import { crossingProblem, landProblem } from "../countryside/land";
import { confirmRemoval } from "../removal";
import { Ground, type Heightmap, heightAt, shownMap, Terrain, TerrainPlugin } from "../terrain";
import { Floors } from "../vehicles/floors";
import { arcTo, bendVia, type Curve, directionTo, type RoadShape, straight } from "./curve";
import { deckAt, syncBridges, warmBridges } from "./bridges";
import { bridgeBetween, joinPieces, type Piece, spanProblem, splitAtWater } from "./crossing";
import { type Bridge, deckHeight, drawRoad, eraseRoad, ROAD_TYPES, type Road, RoadGraph, type RoadType, roadOutline } from "./graph";

export * from "./crossing";
export * from "./curve";
export * from "./graph";
export * from "./route";

/** Seconds between two clicks that make a double-click. */
const DOUBLE_CLICK = 0.35;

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

/** The road network and the road being drawn. */
export const Roads = {
    create: () => ({
        graph: new RoadGraph(),
        /** type of the road being drawn, or null */
        drafting: null as RoadType | null,
        /** how the next stretch is drawn */
        shape: "straight" as RoadShape,
        draft: [] as DraftPoint[],
        /** where the curve being drawn bends, once chosen */
        bend: null as Point2 | null,
        /** terrain point under the cursor, or null */
        cursor: null as Vec3 | null,
        /** id of the selected road, or 0 */
        selected: 0,
        /** id of the road under the cursor, or 0 */
        hovered: 0,
        /** why the last point or road was refused */
        message: "",
        /** counts drawn roads: what one comes to in the plan belongs together */
        group: 0,
        lastClick: { time: -1, x: 0, z: 0 },
        /** bumped on any change the UI should show */
        version: 0,
        /** roads in the ground's road grid, and the graph version and map size it was last updated for */
        drawn: new Map<number, Road>(),
        drawnFor: { graph: -1, size: -1 },
    }),
};

type RoadsState = ReturnType<typeof Roads.create>;

/** The network new roads join: with the planned ones, if there are any. */
export function planGraph(world: World): RoadGraph {
    return world.resource(Intake).roads ?? world.resource(Roads).graph;
}

function changed(state: RoadsState): void {
    state.version++;
}

export function startRoad(world: World, type: RoadType): void {
    const state = world.resource(Roads);
    state.drafting = type;
    state.draft = [];
    state.bend = null;
    state.selected = 0;
    state.message = "";
    changed(state);
}

export function cancelRoad(world: World): void {
    const state = world.resource(Roads);
    state.drafting = null;
    clearDraft(world);
}

/**
 * Where a point placed at (x, z) lands: snapped onto a nearby road node or road, so roads join. Returns the
 * point and whether it snapped.
 */
export function snapRoadPoint(world: World, x: number, z: number): { at: Point2; snapped: boolean } {
    const state = world.resource(Roads);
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
    const { shape, draft, bend } = world.resource(Roads);
    return shape === "curved" && draft.length > 0 && !bend;
}

/** Where a curve's bend placed at (x, z) lands: in line with the road so far when nearly so, so it flows on. */
export function snapBend(world: World, x: number, z: number): { at: Point2; snapped: boolean } {
    const { draft, drafting } = world.resource(Roads);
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

export function planLeg(world: World, map: Heightmap, x: number, z: number, shape = world.resource(Roads).shape): Leg {
    const state = world.resource(Roads);
    const { at, snapped } = snapRoadPoint(world, x, z);
    const leg: Leg = { at, snapped, curve: null, pieces: [], problem: "" };
    const last = state.draft[state.draft.length - 1];
    if (heightAt(map, at[0], at[1]) < 0) leg.problem = last ? "Go on to dry land on the other side to build a bridge" : "A road has to start on dry land";
    if (!last) {
        leg.problem ||= landProblem(world, [at], false, state.graph);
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

/** Why a stretch of road or a bridge can't be built where it is drawn, or "". */
function pieceProblem(world: World, { points, bridge }: Piece): string {
    const graph = planGraph(world);
    if (points.some((p, i) => i > 0 && graph.crossesBridge(points[i - 1]!, p, bridge !== null)))
        return bridge ? "A bridge can't cross another road" : "Roads can only join a bridge at its ends";
    const { graph: built } = world.resource(Roads);
    return bridge ? crossingProblem(world, points[0]!, points.at(-1)!, built) : landProblem(world, points, false, built);
}

/** Choose how the next stretch is drawn; the stretches drawn so far stay as they are. */
export function setRoadShape(world: World, shape: RoadShape): void {
    const state = world.resource(Roads);
    state.shape = shape;
    state.bend = null;
    state.message = "";
    changed(state);
}

/** Drop the points drawn so far, keeping the tool. */
export function clearDraft(world: World): void {
    const state = world.resource(Roads);
    state.draft = [];
    state.bend = null;
    state.message = "";
    changed(state);
}

/**
 * Add a point to the road being drawn, or set where its curve bends (see `choosingBend`). Refuses points in
 * water, water too wide or awkward for a bridge, and curves tighter than the road is wide.
 */
export function addRoadPoint(world: World, x: number, z: number, shape?: RoadShape): boolean {
    const state = world.resource(Roads);
    const map = shownMap(world);
    if (!state.drafting || !map) return false;
    const last = state.draft[state.draft.length - 1];
    if (last && !shape && choosingBend(world)) {
        const { at } = snapBend(world, x, z);
        if (Math.hypot(last.at[0] - at[0], last.at[1] - at[1]) < 0.5) return false;
        state.bend = at;
        state.message = "";
        changed(state);
        return true;
    }
    const { at, curve, pieces, problem } = planLeg(world, map, x, z, shape);
    if (last && Math.hypot(last.at[0] - at[0], last.at[1] - at[1]) < 0.5) return false;
    state.message = problem;
    if (!problem) {
        state.draft.push({ at, path: curve?.path ?? [], pieces, direction: curve ? curve.direction : directionOut(planGraph(world), at) });
        state.bend = null;
    }
    changed(state);
    return !problem;
}

/** The road being drawn as it will be built, through the cursor unless it can't be there: roads, and bridges over water. */
export function draftPieces(world: World): Piece[] {
    const { draft, cursor } = world.resource(Roads);
    const map = shownMap(world);
    const next = cursor && map && draft.length > 0 && !choosingBend(world) ? planLeg(world, map, cursor[0], cursor[2]).pieces : [];
    return joinPieces([...draft.flatMap(({ pieces }) => pieces), ...next]);
}

/**
 * Pieces of a drawn road as they come out once they join the network and each other, or why they can't. A piece of
 * road too short to be anything is left out.
 */
function tryPieces(world: World, map: Heightmap, pieces: readonly Piece[], type: RoadType): { pieces: Piece[]; problem: string } {
    const graph = planGraph(world).clone();
    const out: Piece[] = [];
    const built = new Map<Piece, number>();
    // Roads first, as they are finished first: a bridge then ends where they do.
    for (const piece of [...pieces].sort((a, b) => Number(a.bridge !== null) - Number(b.bridge !== null))) {
        const id = graph.addRoad(piece.points, type, piece.curve, piece.bridge ?? undefined);
        if (id) built.set(piece, id);
    }
    for (const piece of pieces) {
        const id = built.get(piece);
        if (!id) continue;
        if (!piece.bridge) {
            out.push(piece);
            continue;
        }
        const edges = [...graph.edges.values()].filter((edge) => edge.road === id);
        const [edge] = edges;
        if (!edge || edges.length > 1) return { pieces: [], problem: "A bridge can't cross another road" };
        if (graph.edgesAt(edge.a).some((e) => e !== edge && (e.a === edge.b || e.b === edge.b) && graph.bridgeOf(e))) return { pieces: [], problem: "There is a bridge here already" };
        const { points } = graph.roads.get(id)!;
        const [a, b] = [points[0]!, points.at(-1)!];
        const problem = spanProblem(map, a, b);
        if (problem) return { pieces: [], problem };
        out.push({ points: [a, b], curve: new Set(), bridge: bridgeBetween(map, a, b) });
    }
    return { pieces: out, problem: out.length ? "" : "That road is too short" };
}

/** Take back the last click: a curve's bend, or the last point. */
export function undoRoadPoint(world: World): void {
    const state = world.resource(Roads);
    if (!state.drafting || state.draft.length === 0) return;
    if (state.bend) state.bend = null;
    else state.draft.pop();
    state.message = "";
    changed(state);
}

/** Build the drawn road, and the bridges on it. Returns the id of its first piece, or 0 with `message` saying why not, or when it was planned. Stays in drawing mode. */
export function finishRoad(world: World): number {
    const state = world.resource(Roads);
    const map = shownMap(world);
    if (!state.drafting || !map) return 0;
    if (state.draft.length < 2) {
        state.message = "A road needs at least 2 points";
        changed(state);
        return 0;
    }
    const type = state.drafting;
    // What joins up can come to nothing, which only building it shows.
    const { pieces, problem } = tryPieces(world, map, joinPieces(state.draft.flatMap((point) => point.pieces)), type);
    const group = ++state.group;
    let id = 0;
    for (const { points, curve, bridge } of pieces) {
        if (planned(world, { kind: "road", type, points, curve, bridge: bridge !== null, group })) continue;
        const piece = addRoad(world, type, points, curve, bridge !== null);
        id ||= piece;
    }
    state.draft = [];
    state.bend = null;
    state.message = problem;
    changed(state);
    return id;
}

/** Build a road, or a bridge, now. Returns its id, or 0 when nothing of it is left once it joins the others. */
export function addRoad(world: World, type: RoadType, points: readonly Point2[], curve: ReadonlySet<number>, bridge = false): number {
    const state = world.resource(Roads);
    const { map } = world.resource(Terrain);
    const id = state.graph.addRoad(points, type, curve, bridge && map ? bridgeBetween(map, points[0]!, points.at(-1)!) : undefined);
    changed(state);
    return id;
}

/** A left click while drawing a road: add a point; a double-click finishes the road. */
export function roadClick(world: World, x: number, z: number): void {
    const state = world.resource(Roads);
    const now = world.time.realElapsed;
    const last = state.lastClick;
    const isDouble = now - last.time < DOUBLE_CLICK && Math.hypot(x - last.x, z - last.z) < 3;
    state.lastClick = { time: now, x, z };
    // A double-click where a curve would bend ends the road there, straight.
    if (isDouble && state.bend && !addRoadPoint(world, x, z, "straight")) return;
    if (isDouble && state.draft.length >= 2) {
        finishRoad(world);
        return;
    }
    addRoadPoint(world, x, z);
}

export function selectRoad(world: World, id: number): void {
    const state = world.resource(Roads);
    if (state.selected === id) return;
    state.selected = id;
    changed(state);
}

/** Remove a road. Public ones, which came with the map, stay. */
export function deleteRoad(world: World, id: number): void {
    const state = world.resource(Roads);
    if (state.graph.roads.get(id)?.public) return;
    state.graph.deleteRoad(id);
    if (state.selected === id) state.selected = 0;
    changed(state);
}

/** The drawn road under a ground point, or 0. */
export function roadAt(world: World, x: number, z: number): number {
    return world.resource(Roads).graph.edgeAt(x, z)?.road ?? 0;
}

/** Bring the road grid the terrain shader reads up to date, touching only the ground near what changed. */
function syncRoads(world: World, size: number): void {
    const state = world.resource(Roads);
    const grid = world.resource(Ground).roads;
    const { roads, version } = state.graph;
    if (state.drawnFor.size !== size) {
        grid.reset(size);
        state.drawn.clear();
    }
    state.drawnFor = { graph: version, size };
    for (const [id, road] of state.drawn) {
        if (roads.has(id)) continue;
        state.drawn.delete(id);
        eraseRoad(grid, road, state.drawn.values());
    }
    for (const [id, road] of roads) {
        if (state.drawn.has(id)) continue;
        drawRoad(grid, road);
        state.drawn.set(id, road);
    }
}

const HIGHLIGHT = 0xf2c14e;
const SNAPPED = 0x9be37a;
const REFUSED = 0xe5533d;
const CENTERLINE = 0xd8d2c4;

export const RoadsPlugin: Plugin = {
    name: "Roads",
    dependencies: [TerrainPlugin, LinesPlugin],
    initialize(world) {
        // Vehicles drive over the water on the bridges.
        world.resource(Floors).push((x, z) => deckAt(world.resource(Roads).graph, x, z));
        warmBridges(world);
    },
    systems: [
        {
            name: "Roads/Input",
            update(world) {
                const state = world.resource(Roads);
                const { keys } = world.resource(Devices);
                if (state.drafting) {
                    if (keys.pressed.has("Backspace")) undoRoadPoint(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishRoad(world);
                } else if (state.selected && keys.pressed.has("Delete") && !state.graph.roads.get(state.selected)?.public) {
                    if (confirmRemoval(world, `road ${state.selected}`)) deleteRoad(world, state.selected);
                }
                else if (state.selected && keys.pressed.has("Escape")) selectRoad(world, 0);
            },
        },
        {
            name: "Roads/Sync",
            update(world) {
                const state = world.resource(Roads);
                const map = shownMap(world);
                if (!map) return;
                const size = map.settings.size;
                if (state.drawnFor.graph !== state.graph.version || state.drawnFor.size !== size) {
                    syncRoads(world, size);
                    syncBridges(world, state.graph);
                }
            },
        },
        {
            name: "Roads/Draw",
            update(world) {
                const state = world.resource(Roads);
                const map = shownMap(world);
                if (!map) return;
                const graph = state.graph;
                // Outline the selected or hovered road at its full width.
                for (const id of new Set([state.selected, state.hovered])) {
                    const road = graph.roads.get(id);
                    if (!road) continue;
                    if (road.bridge) {
                        drawDeck(world, map, road.points, road.type, HIGHLIGHT, id === state.selected ? 3 : 2, road.bridge);
                        continue;
                    }
                    const loop = roadOutline(road.points, ROAD_TYPES[road.type].width);
                    outline(world, map, loop, HIGHLIGHT, id === state.selected ? 3 : 2);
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

/** Length of the road being drawn, through the cursor, for the live readout. */
export function draftLength(world: World): number {
    const state = world.resource(Roads);
    const map = shownMap(world);
    const paths = state.draft.map((point) => point.path);
    if (state.cursor && map && !choosingBend(world))
        paths.push(planLeg(world, map, state.cursor[0], state.cursor[2]).curve?.path ?? []);
    let sum = 0;
    for (const path of paths) for (let i = 1; i < path.length; i++) sum += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]);
    return sum;
}
