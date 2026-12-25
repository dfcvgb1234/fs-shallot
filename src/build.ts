import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { cancelDrawing, click as fieldClick, fieldAt, Fields, FieldsPlugin, pickAt, selectField, startDrawing } from "./fields";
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

/** What the build menu has active: drawing a field, placing a barn, drawing a road of a type, or nothing. */
export type Tool = null | "field" | "barn" | RoadType;

export const Build = {
    create: () => ({
        tool: null as Tool,
        /** bumped when the tool changes */
        version: 0,
    }),
};

export function isRoadTool(tool: Tool): tool is RoadType {
    return tool !== null && tool in ROAD_TYPES;
}

/** Switch the build tool, ending whatever the previous one was doing. Choosing the active tool turns it off. */
export function setTool(world: World, tool: Tool): void {
    const build = world.resource(Build);
    const next = tool === build.tool ? null : tool;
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
    dependencies: [FieldsPlugin, RoadsPlugin, StructuresPlugin],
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
                if (keys.pressed.has("Escape")) {
                    if (isRoadTool(build.tool) && roads.draft.length > 0) clearDraft(world);
                    else if (build.tool === "barn" || isRoadTool(build.tool)) setTool(world, null);
                }

                for (const event of pointer.buttonEvents)
                    if (event.button === "left" && event.pressed) buildClick(world, event.x, event.y);

                // What is under the cursor: the road being drawn follows it, and roads and buildings light up.
                const cursor = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
                roads.cursor = isRoadTool(build.tool) ? cursor : null;
                const idle = build.tool === null;
                const structures = world.resource(Structures);
                const hoveredStructure = idle && cursor ? (structureAt(world, cursor[0], cursor[2])?.id ?? 0) : 0;
                if (structures.hovered !== hoveredStructure) structures.hovered = hoveredStructure;
                const hoveredRoad = idle && cursor && !hoveredStructure ? roadAt(world, cursor[0], cursor[2]) : 0;
                if (roads.hovered !== hoveredRoad) roads.hovered = hoveredRoad;
            },
        },
    ],
};
