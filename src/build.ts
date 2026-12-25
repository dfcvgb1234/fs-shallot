import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { LinesPlugin } from "@dylanebert/shallot/extras";
import {
    cancelDrawing,
    drapedLine,
    click as fieldClick,
    fieldAt,
    Fields,
    FieldsPlugin,
    pickAt,
    selectField,
    startDrawing,
} from "./fields";
import {
    cancelRoad,
    choosingBend,
    clearDraft,
    ROAD_SHAPE_LIST,
    ROAD_TYPE_LIST,
    ROAD_TYPES,
    type RoadType,
    roadAt,
    roadClick,
    Roads,
    RoadsPlugin,
    selectRoad,
    setRoadShape,
    startRoad,
} from "./roads";
import {
    cancelPlacing,
    placeStructure,
    selectStructure,
    startPlacing,
    structureAt,
    Structures,
    StructuresPlugin,
} from "./structures";
import {
    BRUSH_CORE,
    brushRadii,
    DEFAULT_BRUSH,
    deformTerrain,
    heightAt,
    settleTerrain,
    type Stroke,
    startStroke,
    TERRAIN_TOOLS,
    Terrain,
    type TerrainTool,
} from "./terrain";

/**
 * What the build menu has active: drawing a field, placing a barn, drawing a road of a type, shaping the
 * terrain, or nothing.
 */
export type Tool = null | "field" | "barn" | RoadType | TerrainTool;

export const Build = {
    create: () => ({
        tool: null as Tool,
        /** bumped when the tool or the brush changes */
        version: 0,
        /** the terrain tools' brush */
        brush: { ...DEFAULT_BRUSH },
        /** ground point under the brush, or null */
        brushAt: null as [number, number] | null,
        /** the stroke in progress while the left button is held */
        stroke: null as Stroke | null,
    }),
};

export function isRoadTool(tool: Tool): tool is RoadType {
    return tool !== null && tool in ROAD_TYPES;
}

export function isTerrainTool(tool: Tool): tool is TerrainTool {
    return tool !== null && (TERRAIN_TOOLS as readonly string[]).includes(tool);
}

/** Brush radii for the current map, in meters. */
export function brushRange(world: World): [min: number, max: number] {
    const { map, settings } = world.resource(Terrain);
    return brushRadii((map?.settings ?? settings).size);
}

/** Change the terrain brush; the radius is kept within `brushRange` and the strength within 0 to 1. */
export function setBrush(world: World, brush: Partial<{ radius: number; strength: number }>): void {
    const build = world.resource(Build);
    const [low, high] = brushRange(world);
    build.brush.radius = Math.max(low, Math.min(high, brush.radius ?? build.brush.radius));
    if (brush.strength !== undefined) build.brush.strength = Math.max(0.05, Math.min(1, brush.strength));
    build.version++;
}

/** End the terrain stroke in progress, if any, and let the rest of the game catch up with the new ground. */
export function endStroke(world: World): void {
    const build = world.resource(Build);
    if (!build.stroke) return;
    build.stroke = null;
    settleTerrain(world);
}

/**
 * Shape the terrain under `at` for `dt` seconds with the active terrain tool; `lower` turns raise into lower.
 * Starts a stroke if none is in progress (flatten then levels to the ground height here). Exported for tests.
 */
export function brushStroke(world: World, at: [number, number], dt: number, lower = false): void {
    const build = world.resource(Build);
    const map = world.resource(Terrain).map;
    if (!isTerrainTool(build.tool) || !map) return;
    // Flatten levels to the ground height where the stroke began.
    build.stroke ??= startStroke(map.heights, build.tool, heightAt(map, at[0], at[1]));
    build.stroke.tool = build.tool;
    build.stroke.lower = lower;
    deformTerrain(world, at, build.brush, build.stroke, dt);
}

/** Switch the build tool, ending whatever the previous one was doing. Choosing the active tool turns it off. */
export function setTool(world: World, tool: Tool): void {
    const build = world.resource(Build);
    const next = tool === build.tool ? null : tool;
    endStroke(world);
    build.brushAt = null;
    if (next !== "field" && world.resource(Fields).mode === "drawing") cancelDrawing(world);
    if (!isRoadTool(next) && world.resource(Roads).drafting) cancelRoad(world);
    if (next !== "barn" && world.resource(Structures).ghost) cancelPlacing(world);
    if (next !== null) select(world, null);
    if (next === "field") startDrawing(world);
    else if (next === "barn") startPlacing(world, "vehicle-barn");
    else if (isRoadTool(next)) {
        const roads = world.resource(Roads);
        // Switching road type keeps the points drawn so far.
        const { draft, bend } = roads;
        startRoad(world, next);
        if (isRoadTool(build.tool)) Object.assign(roads, { draft, bend });
    }
    build.tool = next;
    build.version++;
}

/** Select one thing on the map (or nothing), and clear every other selection. */
export function select(world: World, target: { kind: "field" | "road" | "structure"; id: number } | null): void {
    selectField(world, target?.kind === "field" ? target.id : 0);
    selectRoad(world, target?.kind === "road" ? target.id : 0);
    selectStructure(world, target?.kind === "structure" ? target.id : 0);
}

/** What a click at a ground point selects: a building first, then a road, then a field. */
export function selectAt(world: World, x: number, z: number): void {
    const structure = structureAt(world, x, z);
    if (structure) return select(world, { kind: "structure", id: structure.id });
    const road = roadAt(world, x, z);
    if (road) return select(world, { kind: "road", id: road });
    const field = fieldAt(world, x, z);
    select(world, field ? { kind: "field", id: field.id } : null);
}

/** Handle one left click at a canvas position, for the active tool. Exported for tests. */
export function buildClick(world: World, x: number, y: number): void {
    const tool = world.resource(Build).tool;
    if (tool === "field") {
        fieldClick(world, x, y);
        return;
    }
    if (tool === "barn") {
        if (placeStructure(world)) setTool(world, null);
        return;
    }
    const hit = pickAt(world, x, y);
    if (isRoadTool(tool)) {
        if (!hit) return;
        const roads = world.resource(Roads);
        // A curve's bend isn't on the road, so it can be anywhere.
        if (!choosingBend(world) && structureAt(world, hit[0], hit[2])) {
            roads.message = "Roads can't go through buildings";
            roads.version++;
            return;
        }
        roadClick(world, hit[0], hit[2]);
        return;
    }
    if (hit) selectAt(world, hit[0], hit[2]);
    else select(world, null);
}

export const BuildPlugin: Plugin = {
    name: "Build",
    dependencies: [FieldsPlugin, RoadsPlugin, StructuresPlugin, LinesPlugin],
    systems: [
        {
            name: "Build/Input",
            update(world) {
                const build = world.resource(Build);
                const roads = world.resource(Roads);
                const { keys, pointer } = world.resource(Devices);
                // A field closed (or cancelled with Esc) ends the field tool.
                if (build.tool === "field" && world.resource(Fields).mode !== "drawing") setTool(world, null);

                if (keys.pressed.has("KeyF")) setTool(world, "field");
                if (keys.pressed.has("KeyB")) setTool(world, "barn");
                if (keys.pressed.has("KeyG")) {
                    // Cycle through the road types, then off.
                    const i = isRoadTool(build.tool) ? ROAD_TYPE_LIST.indexOf(build.tool) + 1 : 0;
                    setTool(world, i < ROAD_TYPE_LIST.length ? ROAD_TYPE_LIST[i]! : null);
                }
                if (isRoadTool(build.tool) && keys.pressed.has("KeyC")) {
                    const next = (ROAD_SHAPE_LIST.indexOf(roads.shape) + 1) % ROAD_SHAPE_LIST.length;
                    setRoadShape(world, ROAD_SHAPE_LIST[next]!);
                }
                if (keys.pressed.has("KeyT")) {
                    // Cycle through the terrain tools, then off.
                    const i = isTerrainTool(build.tool) ? TERRAIN_TOOLS.indexOf(build.tool) + 1 : 0;
                    setTool(world, i < TERRAIN_TOOLS.length ? TERRAIN_TOOLS[i]! : null);
                }
                if (isTerrainTool(build.tool)) {
                    // A map of another size has another range of brush sizes.
                    const [low, high] = brushRange(world);
                    if (build.brush.radius < low || build.brush.radius > high) setBrush(world, {});
                    // [ and ] size the brush.
                    if (keys.pressed.has("BracketLeft")) setBrush(world, { radius: build.brush.radius / 1.25 });
                    if (keys.pressed.has("BracketRight")) setBrush(world, { radius: build.brush.radius * 1.25 });
                }
                if (keys.pressed.has("Escape")) {
                    if (isTerrainTool(build.tool)) setTool(world, null);
                    else if (isRoadTool(build.tool) && roads.draft.length > 0) clearDraft(world);
                    else if (build.tool === "barn" || isRoadTool(build.tool)) setTool(world, null);
                }

                // What is under the cursor: the road being drawn follows it, and roads and buildings light up.
                const cursor = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;

                if (isTerrainTool(build.tool)) {
                    // Hold the left button to shape the ground under the brush; Shift lowers instead of raising.
                    build.brushAt = cursor ? [cursor[0], cursor[2]] : null;
                    const pressed = pointer.buttonEvents.some((e) => e.button === "left" && e.pressed);
                    if (build.brushAt && (pressed || (build.stroke && pointer.left))) {
                        const shift = keys.held.has("ShiftLeft") || keys.held.has("ShiftRight");
                        brushStroke(world, build.brushAt, Math.min(world.time.deltaTime, 0.1), shift);
                    }
                    if (build.stroke && !pointer.left) endStroke(world);
                } else {
                    for (const event of pointer.buttonEvents)
                        if (event.button === "left" && event.pressed) buildClick(world, event.x, event.y);
                }

                roads.cursor = isRoadTool(build.tool) ? cursor : null;
                const idle = build.tool === null;
                const structures = world.resource(Structures);
                const hoveredStructure = idle && cursor ? (structureAt(world, cursor[0], cursor[2])?.id ?? 0) : 0;
                if (structures.hovered !== hoveredStructure) structures.hovered = hoveredStructure;
                const hoveredRoad = idle && cursor && !hoveredStructure ? roadAt(world, cursor[0], cursor[2]) : 0;
                if (roads.hovered !== hoveredRoad) roads.hovered = hoveredRoad;
            },
        },
        {
            name: "Build/Brush",
            update(world) {
                const build = world.resource(Build);
                const map = world.resource(Terrain).map;
                if (!isTerrainTool(build.tool) || !build.brushAt || !map) return;
                const { keys } = world.resource(Devices);
                const lower = build.tool === "raise" && (keys.held.has("ShiftLeft") || keys.held.has("ShiftRight"));
                const color = BRUSH_COLORS[lower ? "lower" : build.tool];
                const { radius } = build.brush;
                // The brush's reach, and inside it the level core (flatten) or where it works at half strength.
                ring(world, build.brushAt, radius, color, 2);
                ring(world, build.brushAt, radius * (build.tool === "flatten" ? BRUSH_CORE : 0.5), color, 1);
            },
        },
    ],
};

const BRUSH_COLORS = { flatten: 0xffffff, raise: 0xf2c14e, lower: 0x6fb7ff, smooth: 0x9be37a };

/** A circle draped over the terrain. */
function ring(world: World, at: readonly [number, number], radius: number, color: number, width: number): void {
    const map = world.resource(Terrain).map;
    if (!map || radius <= 0) return;
    const steps = Math.max(16, Math.ceil(radius * 2));
    let previous: [number, number] = [at[0] + radius, at[1]];
    for (let s = 1; s <= steps; s++) {
        const a = (s / steps) * Math.PI * 2;
        const next: [number, number] = [at[0] + Math.cos(a) * radius, at[1] + Math.sin(a) * radius];
        drapedLine(world, map, previous, next, color, width);
        previous = next;
    }
}
