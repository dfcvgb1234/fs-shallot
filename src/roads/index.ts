import type { Plugin, World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import { drapedLine, post, postSize } from "../fields";
import type { Point2 } from "../fields/geometry";
import type { Vec3 } from "../picking";
import { Ground, type Heightmap, heightAt, Terrain, TerrainPlugin } from "../terrain";
import { drawRoad, eraseRoad, ROAD_TYPES, type Road, RoadGraph, type RoadType, roadOutline } from "./graph";

export * from "./graph";
export * from "./route";

/** Seconds between two clicks that make a double-click. */
const DOUBLE_CLICK = 0.35;

/** The road network and the road being drawn. */
export const Roads = {
    create: () => ({
        graph: new RoadGraph(),
        /** type of the road being drawn, or null */
        drafting: null as RoadType | null,
        draft: [] as Point2[],
        /** terrain point under the cursor, or null */
        cursor: null as Vec3 | null,
        /** id of the selected road, or 0 */
        selected: 0,
        /** id of the road under the cursor, or 0 */
        hovered: 0,
        /** why the last point or road was refused */
        message: "",
        lastClick: { time: -1, x: 0, z: 0 },
        /** bumped on any change the UI should show */
        version: 0,
        /** roads in the ground's road grid, and the graph version and map size it was last updated for */
        drawn: new Map<number, Road>(),
        drawnFor: { graph: -1, size: -1 },
    }),
};

type RoadsState = ReturnType<typeof Roads.create>;

function changed(state: RoadsState): void {
    state.version++;
}

export function startRoad(world: World, type: RoadType): void {
    const state = world.resource(Roads);
    state.drafting = type;
    state.draft = [];
    state.selected = 0;
    state.message = "";
    changed(state);
}

export function cancelRoad(world: World): void {
    const state = world.resource(Roads);
    state.drafting = null;
    state.draft = [];
    state.message = "";
    changed(state);
}

/**
 * Where a point placed at (x, z) lands: snapped onto a nearby road node or road, so roads join. Returns the
 * point and whether it snapped.
 */
export function snapRoadPoint(world: World, x: number, z: number): { at: Point2; snapped: boolean } {
    const state = world.resource(Roads);
    const radius = ROAD_TYPES[state.drafting ?? "dirt-road"].width;
    const hit = state.graph.snap(x, z, radius);
    if (!hit) return { at: [x, z], snapped: false };
    if ("node" in hit) {
        const node = state.graph.node(hit.node);
        return { at: [node.x, node.z], snapped: true };
    }
    return { at: hit.at, snapped: true };
}

/** Whether the straight line a→b passes over water anywhere (sampled every meter). */
export function crossesWater(map: Heightmap, a: Point2, b: Point2): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        if (heightAt(map, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t) < 0) return true;
    }
    return false;
}

/** Add a point to the road being drawn. Refuses points in water, and legs across it. */
export function addRoadPoint(world: World, x: number, z: number): boolean {
    const state = world.resource(Roads);
    const map = world.resource(Terrain).map;
    if (!state.drafting || !map) return false;
    const { at } = snapRoadPoint(world, x, z);
    if (heightAt(map, at[0], at[1]) < 0) {
        state.message = "Roads can't be built in water";
        changed(state);
        return false;
    }
    const last = state.draft[state.draft.length - 1];
    if (last && Math.hypot(last[0] - at[0], last[1] - at[1]) < 0.5) return false;
    if (last && crossesWater(map, last, at)) {
        state.message = "Roads can't cross water";
        changed(state);
        return false;
    }
    state.draft.push(at);
    state.message = "";
    changed(state);
    return true;
}

export function undoRoadPoint(world: World): void {
    const state = world.resource(Roads);
    if (!state.drafting || state.draft.length === 0) return;
    state.draft.pop();
    state.message = "";
    changed(state);
}

/** Build the drawn road. Returns its id, or 0 with `message` saying why not. Stays in drawing mode. */
export function finishRoad(world: World): number {
    const state = world.resource(Roads);
    if (!state.drafting) return 0;
    if (state.draft.length < 2) {
        state.message = "A road needs at least 2 points";
        changed(state);
        return 0;
    }
    const id = state.graph.addRoad(state.draft, state.drafting);
    state.draft = [];
    state.message = id ? "" : "That road is too short";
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

export function deleteRoad(world: World, id: number): void {
    const state = world.resource(Roads);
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
    systems: [
        {
            name: "Roads/Input",
            update(world) {
                const state = world.resource(Roads);
                const { keys } = world.resource(Devices);
                if (state.drafting) {
                    if (keys.pressed.has("Backspace")) undoRoadPoint(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishRoad(world);
                } else if (state.selected && keys.pressed.has("Delete")) deleteRoad(world, state.selected);
                else if (state.selected && keys.pressed.has("Escape")) selectRoad(world, 0);
            },
        },
        {
            name: "Roads/Sync",
            update(world) {
                const state = world.resource(Roads);
                const map = world.resource(Terrain).map;
                if (!map) return;
                const size = map.settings.size;
                if (state.drawnFor.graph !== state.graph.version || state.drawnFor.size !== size) syncRoads(world, size);
            },
        },
        {
            name: "Roads/Draw",
            update(world) {
                const state = world.resource(Roads);
                const map = world.resource(Terrain).map;
                if (!map) return;
                const graph = state.graph;
                // Outline the selected or hovered road at its full width.
                for (const id of new Set([state.selected, state.hovered])) {
                    const road = graph.roads.get(id);
                    if (!road) continue;
                    const loop = roadOutline(road.points, ROAD_TYPES[road.type].width);
                    outline(world, map, loop, HIGHLIGHT, id === state.selected ? 3 : 2);
                }
                if (!state.drafting) return;
                const width = ROAD_TYPES[state.drafting].width;
                const postHeight = postSize(world);
                const snap = state.cursor ? snapRoadPoint(world, state.cursor[0], state.cursor[2]) : null;
                const points = snap ? [...state.draft, snap.at] : state.draft;
                // The road as it will be built, through the cursor: its edges, and a faint centerline.
                const last = state.draft[state.draft.length - 1];
                const refused =
                    !!snap && (heightAt(map, snap.at[0], snap.at[1]) < 0 || (!!last && crossesWater(map, last, snap.at)));
                const color = refused ? REFUSED : snap?.snapped ? SNAPPED : 0xffffff;
                outline(world, map, roadOutline(points, width), color, 3);
                for (let i = 0; i + 1 < points.length; i++) drapedLine(world, map, points[i]!, points[i + 1]!, CENTERLINE, 1);
                for (const p of state.draft) post(world, map, p, 0xffffff, postHeight, 3);
                if (snap) post(world, map, snap.at, snap.snapped ? SNAPPED : HIGHLIGHT, postHeight * 0.7, snap.snapped ? 3 : 2);
            },
        },
    ],
};

/** A closed loop draped over the terrain. */
function outline(world: World, map: Heightmap, loop: readonly Point2[], color: number, width: number): void {
    for (let i = 0; i + 1 < loop.length; i++) drapedLine(world, map, loop[i]!, loop[i + 1]!, color, width);
    if (loop.length > 2) drapedLine(world, map, loop[loop.length - 1]!, loop[0]!, color, width);
}

/** Length of the road being drawn, through the cursor, for the live readout. */
export function draftLength(world: World): number {
    const state = world.resource(Roads);
    const points = state.cursor ? [...state.draft, [state.cursor[0], state.cursor[2]] as Point2] : state.draft;
    let sum = 0;
    for (let i = 0; i + 1 < points.length; i++)
        sum += Math.hypot(points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]);
    return sum;
}
