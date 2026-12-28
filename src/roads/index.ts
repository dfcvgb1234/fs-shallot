import type { Plugin, World } from "@dylanebert/shallot";
import type { Point2 } from "../fields/geometry";
import { Intake, planned } from "../planning/intake";
import { crossingProblem, landProblem } from "../countryside/land";
import { Ground, type Heightmap, heightAt, shownMap, Terrain, TerrainPlugin } from "../terrain";
import { Floors } from "../vehicles/floors";
import { deckAt } from "./bridges";
import { bridgeBetween, type Piece, spanProblem } from "./crossing";
import { drawRoad, eraseRoad, type Road, ROAD_TYPES, RoadGraph, type RoadType } from "./graph";

export * from "./crossing";
export * from "./curve";
export * from "./graph";
export * from "./route";

/** The road network. */
export const Roads = {
    create: () => ({
        graph: new RoadGraph(),
        /** counts drawn roads: what one comes to in the plan belongs together */
        group: 0,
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

/** Why a stretch of road or a bridge can't be built where it is drawn, or "". */
export function pieceProblem(world: World, { points, bridge }: Piece): string {
    const graph = planGraph(world);
    if (points.some((p, i) => i > 0 && graph.crossesBridge(points[i - 1]!, p, bridge !== null)))
        return bridge ? "A bridge can't cross another road" : "Roads can only join a bridge at its ends";
    const { graph: built } = world.resource(Roads);
    return bridge ? crossingProblem(world, points[0]!, points.at(-1)!, built) : landProblem(world, points, false, built);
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

/** Build a road the player drew, with the bridges on it, or put them into the plan. Returns why it can't be, or "". */
export function layRoad(world: World, type: RoadType, drawn: readonly Piece[]): string {
    const state = world.resource(Roads);
    const map = shownMap(world);
    if (!map) return "No terrain";
    const wrong = drawn.map((piece) => pieceProblem(world, piece)).find((p) => p);
    if (wrong) return wrong;
    // What joins up can come to nothing, which only building it shows.
    const { pieces, problem } = tryPieces(world, map, drawn, type);
    const group = ++state.group;
    for (const { points, curve, bridge } of pieces)
        if (!planned(world, { kind: "road", type, points, curve, bridge: bridge !== null, group })) addRoad(world, type, points, curve, bridge !== null);
    return problem;
}

/** Build a road, or a bridge, now. Returns its id, or 0 when nothing of it is left once it joins the others. */
export function addRoad(world: World, type: RoadType, points: readonly Point2[], curve: ReadonlySet<number>, bridge = false): number {
    const state = world.resource(Roads);
    const { map } = world.resource(Terrain);
    const id = state.graph.addRoad(points, type, curve, bridge && map ? bridgeBetween(map, points[0]!, points.at(-1)!) : undefined);
    changed(state);
    return id;
}

/** Remove a road. Public ones, which came with the map, stay. */
export function deleteRoad(world: World, id: number): void {
    const state = world.resource(Roads);
    if (state.graph.roads.get(id)?.public) return;
    state.graph.deleteRoad(id);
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

export const RoadsPlugin: Plugin = {
    name: "Roads",
    dependencies: [TerrainPlugin],
    initialize(world) {
        // Vehicles drive over the water on the bridges.
        world.resource(Floors).push((x, z) => deckAt(world.resource(Roads).graph, x, z));
    },
    systems: [
        {
            name: "Roads/Sync",
            update(world) {
                const state = world.resource(Roads);
                const map = shownMap(world);
                if (!map) return;
                const size = map.settings.size;
                if (state.drawnFor.graph !== state.graph.version || state.drawnFor.size !== size) {
                    syncRoads(world, size);
                }
            },
        },
    ],
};

