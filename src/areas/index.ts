import type { Plugin, World } from "@dylanebert/shallot";
import { FieldsPlugin } from "../fields";
import { bounds, type Point2, pointInPolygon, polygonArea } from "../fields/geometry";
import { outlineProblem } from "../fields/outline";
import { planned } from "../planning/intake";
import { landProblem } from "../countryside/land";
import { Ground, type Surface, Terrain, TerrainPlugin } from "../terrain";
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

/** Why an outline can't become an area, or "". */
export function areaProblem(world: World, points: Point2[]): string {
    const problem = outlineProblem(points, "An area", MIN_AREA) || landProblem(world, points, true);
    return !problem && polygonArea(points) > MAX_AREA ? `Too large: an area can be at most ${MAX_AREA / 10000} ha` : problem;
}

/** Make an area of what the player drew, or put it into the plan. Returns why it can't be, or "". */
export function layArea(world: World, surface: Surface, points: Point2[]): string {
    const problem = areaProblem(world, points);
    if (problem) return problem;
    const id = world.resource(Areas).nextId++;
    if (!planned(world, { kind: "area", id, surface, points })) createArea(world, surface, points, id);
    return "";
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
    changed(world);
}

/** The area seen at a ground point: the last one made there. */
export function areaAt(world: World, x: number, z: number): Area | null {
    return world.resource(Areas).list.findLast((a) => pointInPolygon(x, z, a.points)) ?? null;
}

export const AreasPlugin: Plugin = {
    name: "Areas",
    dependencies: [TerrainPlugin, FieldsPlugin],
    systems: [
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
    ],
};
