import type { Plugin, World } from "@dylanebert/shallot";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import { Fields, FieldsPlugin } from "../fields";
import { bounds, type Point2, pointInPolygon, polygonArea } from "../fields/geometry";
import {
    addOutlineCorner,
    drapedLine,
    drawDraft,
    nearestCorner,
    outlineArea,
    outlineClick,
    outlineProblem,
    pickAt,
    post,
    postSize,
} from "../fields/outline";
import type { Vec3 } from "../picking";
import { Intake, planned } from "../planning/intake";
import { landProblem, ontoLand } from "../countryside/land";
import { confirmRemoval } from "../removal";
import { Ground, shownMap, type Surface, Terrain, TerrainPlugin } from "../terrain";
import { type Box, drawAreas } from "./surface";

export * from "./surface";

/** A piece of ground with its own surface: a yard, a gravel lot, a lawn. */
export interface Area {
    id: number;
    name: string;
    surface: Surface;
    /** corners on the ground plane, in order */
    points: Point2[];
}

export const SURFACE_LABELS: Record<Surface, string> = {
    asphalt: "Asphalt",
    gravel: "Gravel",
    dirt: "Dirt",
    grass: "Mown grass",
};

/** Smallest and largest area that can be made, in m². */
export const MIN_AREA = 4;
export const MAX_AREA = 1_000_000;

export const Areas = {
    create: () => ({
        /** in the order they were made: a later one covers those under it */
        list: [] as Area[],
        nextId: 1,
        /** id of the selected area, or 0 */
        selected: 0,
        /** id of the area under the cursor, or 0 */
        hovered: 0,
        /** the surface being drawn, or null */
        drawing: null as Surface | null,
        draft: [] as Point2[],
        /** where the next corner would go, or null */
        cursor: null as Vec3 | null,
        message: "",
        lastClick: { time: -1, x: 0, y: 0 },
        /** bumped on any change the UI should show */
        version: 0,
        /** ground that has to be drawn again */
        stale: [] as Box[],
        terrainVersion: -1,
    }),
};

function changed(world: World): void {
    world.resource(Areas).version++;
}

/** Draw areas of a surface; switching surface keeps the corners placed so far. */
export function startArea(world: World, surface: Surface): void {
    const state = world.resource(Areas);
    if (!state.drawing) state.draft = [];
    state.drawing = surface;
    state.selected = 0;
    state.message = "";
    changed(world);
}

export function cancelArea(world: World): void {
    const state = world.resource(Areas);
    state.drawing = null;
    state.draft = [];
    state.message = "";
    changed(world);
}

/** Where a corner placed at (x, z) lands: on a nearby corner of a field or another area. */
export function snapAreaCorner(world: World, x: number, z: number): Point2 {
    const { areas, fields } = world.resource(Intake);
    const corners = [...world.resource(Areas).list, ...world.resource(Fields).list, ...areas, ...fields].flatMap((a) => a.points);
    const snapped = nearestCorner(world, x, z, corners);
    return snapped ? [snapped[0], snapped[1]] : ontoLand(world, x, z);
}

export function addAreaCorner(world: World, x: number, z: number): boolean {
    const state = world.resource(Areas);
    if (!state.drawing) return false;
    const problem = landProblem(world, [...state.draft.slice(-1), [x, z]]);
    const added = !problem && addOutlineCorner(state, x, z);
    if (problem) state.message = problem;
    changed(world);
    return added;
}

export function undoAreaCorner(world: World): void {
    const state = world.resource(Areas);
    if (!state.drawing || state.draft.length === 0) return;
    state.draft.pop();
    state.message = "";
    changed(world);
}

/** Make an area. Of overlapping ones, that with the highest id shows. */
export function createArea(world: World, surface: Surface, points: Point2[], id = world.resource(Areas).nextId++): Area {
    const state = world.resource(Areas);
    const area: Area = { id, name: `${SURFACE_LABELS[surface]} ${id}`, surface, points };
    state.list.push(area);
    state.list.sort((a, b) => a.id - b.id);
    state.stale.push(bounds(points));
    changed(world);
    return area;
}

/** Close the outline into an area. Returns it, or null with `message` saying why not, or when it was planned. */
export function finishArea(world: World): Area | null {
    const state = world.resource(Areas);
    if (!state.drawing) return null;
    state.message = outlineProblem(state.draft, "An area", MIN_AREA) || landProblem(world, state.draft, true);
    if (!state.message && polygonArea(state.draft) > MAX_AREA) state.message = `Too large: an area can be at most ${MAX_AREA / 10000} ha`;
    changed(world);
    if (state.message) return null;
    const id = state.nextId++;
    const { drawing: surface, draft: points } = state;
    cancelArea(world);
    if (planned(world, { kind: "area", id, surface, points })) return null;
    const area = createArea(world, surface, points, id);
    state.selected = id;
    return area;
}

/** Handle one left click at a canvas position while drawing: place a corner or close the outline. */
export function areaClick(world: World, x: number, y: number): void {
    const state = world.resource(Areas);
    const act = outlineClick(world, state, x, y);
    if (act === "close") finishArea(world);
    else if (act) addAreaCorner(world, ...snapAreaCorner(world, ...act));
}

export function selectArea(world: World, id: number): void {
    const state = world.resource(Areas);
    if (state.selected === id) return;
    state.selected = id;
    changed(world);
}

export function renameArea(world: World, id: number, name: string): void {
    const area = world.resource(Areas).list.find((a) => a.id === id);
    if (!area || !name.trim()) return;
    area.name = name.trim();
    changed(world);
}

/** Lay another surface on an area now. */
export function setSurface(world: World, id: number, surface: Surface): void {
    const state = world.resource(Areas);
    const area = state.list.find((a) => a.id === id);
    if (!area || area.surface === surface) return;
    // A name nobody chose follows the surface.
    if (area.name === `${SURFACE_LABELS[area.surface]} ${id}`) area.name = `${SURFACE_LABELS[surface]} ${id}`;
    area.surface = surface;
    state.stale.push(bounds(area.points));
    changed(world);
}

export function deleteArea(world: World, id: number): void {
    const state = world.resource(Areas);
    const area = state.list.find((a) => a.id === id);
    if (!area) return;
    state.list = state.list.filter((a) => a !== area);
    state.stale.push(bounds(area.points));
    if (state.selected === id) state.selected = 0;
    changed(world);
}

/** The area seen at a ground point: the last one made there. */
export function areaAt(world: World, x: number, z: number): Area | null {
    return world.resource(Areas).list.findLast((a) => pointInPolygon(x, z, a.points)) ?? null;
}

/** Size of the outline being drawn, for the live readout, in m². */
export function draftSurface(world: World): number {
    const state = world.resource(Areas);
    return outlineArea(state.draft, state.cursor);
}

export const AreasPlugin: Plugin = {
    name: "Areas",
    dependencies: [TerrainPlugin, FieldsPlugin, LinesPlugin],
    systems: [
        {
            name: "Areas/Input",
            update(world) {
                const state = world.resource(Areas);
                const { keys, pointer } = world.resource(Devices);
                if (state.drawing) {
                    if (keys.pressed.has("Escape")) cancelArea(world);
                    if (keys.pressed.has("Backspace")) undoAreaCorner(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishArea(world);
                } else if (state.selected && keys.pressed.has("Delete")) {
                    if (confirmRemoval(world, `area ${state.selected}`)) deleteArea(world, state.selected);
                }
                else if (state.selected && keys.pressed.has("Escape")) selectArea(world, 0);
                state.cursor = null;
                const hit = state.drawing && pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
                if (hit) {
                    const [x, z] = snapAreaCorner(world, hit[0], hit[2]);
                    state.cursor = [x, hit[1], z];
                }
            },
        },
        {
            name: "Areas/Sync",
            update(world) {
                const state = world.resource(Areas);
                const terrain = world.resource(Terrain);
                if (!terrain.map) return;
                const grid = world.resource(Ground).areas;
                if (state.terrainVersion !== terrain.version) {
                    state.terrainVersion = terrain.version;
                    if (grid.size !== terrain.map.settings.size) {
                        grid.reset(terrain.map.settings.size);
                        state.stale = state.list.map((a) => bounds(a.points));
                    }
                }
                for (const box of state.stale) drawAreas(grid, state.list, box);
                state.stale = [];
            },
        },
        {
            name: "Areas/Draw",
            update(world) {
                const state = world.resource(Areas);
                const map = shownMap(world);
                if (!map) return;
                // An area shows as what it is; only the selected or hovered one is outlined.
                for (const area of state.list) {
                    const selected = area.id === state.selected;
                    if (!selected && area.id !== state.hovered) continue;
                    for (const [i, p] of area.points.entries()) {
                        drapedLine(world, map, p, area.points[(i + 1) % area.points.length]!, 0xf2c14e, selected ? 3 : 2);
                        if (selected) post(world, map, p, 0xf2c14e, postSize(world), 2);
                    }
                }
                if (state.drawing) drawDraft(world, map, state.draft, state.cursor);
            },
        },
    ],
};
