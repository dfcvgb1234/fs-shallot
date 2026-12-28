import type { Plugin, World } from "@dylanebert/shallot";
import { drawLine, LinesPlugin } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import { areaAt, Areas, cancelArea, selectArea, startArea } from "./areas";
import { areaClick, AreasInputPlugin } from "./areas/input";
import { BARRIER_TYPE_LIST, BARRIER_TYPES, barrierAt, Barriers, type BarrierType, cancelBarrier, clearBarrierDraft, placeGate, selectBarrier, setGating, startBarrier } from "./barriers";
import { barrierClick, barrierReach, BarriersInputPlugin } from "./barriers/input";
import { buildsMarkets } from "./countryside";
import { earthReach, Land, plotAt, selectPlot } from "./countryside/land";
import { cancelDrawing, fieldAt, Fields, selectField, startDrawing } from "./fields";
import { click as fieldClick, FieldsInputPlugin } from "./fields/input";
import { Intake, keepStroke, Planning, PlanningPlugin, setPlanning, undoPlan } from "./planning";
import { cancelRoad, choosingBend, clearDraft, ROAD_SHAPE_LIST, ROAD_TYPE_LIST, ROAD_TYPES, roadAt, Roads, type RoadType, selectRoad, setRoadShape, startRoad } from "./roads";
import { roadClick, RoadsInputPlugin } from "./roads/input";
import { RtsCamera } from "./rts-camera";
import { Selection, selectVehicle } from "./selection";
import { cancelPlacing, PARKING_KINDS, placeStructure, selectStructure, startPlacing, STRUCTURE_LIST, structureAt, type StructureKind, Structures } from "./structures";
import { StructuresInputPlugin } from "./structures/input";
import { BRUSH_CORE, brushRadii, DEFAULT_BRUSH, deformTerrain, heightAt, settleTerrain, shownMap, startStroke, type Stroke, type Surface, SURFACES, Terrain, TERRAIN_TOOLS, type TerrainTool } from "./terrain";
import { aimPlant, clearPlants, plantAt, setPlanting, SPECIES, type Species, SPECIES_LIST, undoPlant, VegetationPlugin } from "./vegetation";
import { type Vehicle, vehicleOnRay, Vehicles } from "./vehicles";
import { compose, IDENTITY, type Vec3 } from "./vehicles/rig";
import { shownVehicle } from "./view/between";
import { drapedLine, pickAt } from "./view/ground";
import { screenRay } from "./view/screen";

/**
 * What the build menu has active: drawing a field, an area of a surface, a road of a type, a hedge or a fence;
 * placing a building or a gate; planting a species or clearing plants; shaping the terrain; or nothing.
 */
export type Tool =
    | null
    | "field"
    | Surface
    | StructureKind
    | RoadType
    | BarrierType
    | "gate"
    | Species
    | "clear-plants"
    | TerrainTool;

/** Smallest and largest radius of the brush that clears plants, meters. */
const CLEAR_BRUSH = [1.5, 60] as const;

export const Build = {
    create: () => ({
        tool: null as Tool,
        /** bumped when the tool or the brush changes */
        version: 0,
        /** the terrain tools' brush */
        brush: { ...DEFAULT_BRUSH },
        /** radius of the brush that clears plants, meters */
        clearRadius: 8,
        /** ground point under the brush, or null */
        brushAt: null as [number, number] | null,
        /** the stroke in progress while the left button is held */
        stroke: null as Stroke | null,
        /** whether the left button is held on the brush that clears plants */
        clearing: false,
    }),
};

export function isRoadTool(tool: Tool): tool is RoadType {
    return tool !== null && tool in ROAD_TYPES;
}

export function isTerrainTool(tool: Tool): tool is TerrainTool {
    return tool !== null && (TERRAIN_TOOLS as readonly string[]).includes(tool);
}

export function isAreaTool(tool: Tool): tool is Surface {
    return tool !== null && (SURFACES as readonly string[]).includes(tool);
}

export function isStructureTool(tool: Tool): tool is StructureKind {
    return tool !== null && STRUCTURE_LIST.some(({ kind }) => kind === tool);
}

export function isBarrierTool(tool: Tool): tool is BarrierType {
    return tool !== null && tool in BARRIER_TYPES;
}

export function isPlantTool(tool: Tool): tool is Species {
    return tool !== null && tool in SPECIES;
}

/** Radius of the active brush, meters. */
export function brushRadius(world: World): number {
    const build = world.resource(Build);
    return build.tool === "clear-plants" ? build.clearRadius : build.brush.radius;
}

/** Radii the active brush can have, in meters; the terrain's depend on the current map. */
export function brushRange(world: World): [min: number, max: number] {
    if (world.resource(Build).tool === "clear-plants") return [...CLEAR_BRUSH];
    const { map, settings } = world.resource(Terrain);
    return brushRadii((map?.settings ?? settings).size);
}

/** Change the active brush; the radius is kept within `brushRange` and the strength within 0 to 1. */
export function setBrush(world: World, brush: Partial<{ radius: number; strength: number }>): void {
    const build = world.resource(Build);
    const [low, high] = brushRange(world);
    const radius = Math.max(low, Math.min(high, brush.radius ?? brushRadius(world)));
    if (build.tool === "clear-plants") build.clearRadius = radius;
    else build.brush.radius = radius;
    if (brush.strength !== undefined) build.brush.strength = Math.max(0.05, Math.min(1, brush.strength));
    build.version++;
}

/** End the terrain stroke in progress, if any: it goes into the plan, or the rest of the game catches up with the new ground. */
export function endStroke(world: World): void {
    const build = world.resource(Build);
    if (!build.stroke) return;
    build.stroke = null;
    keepStroke(world);
    settleTerrain(world);
}

/** Close the plan, putting away the tool in hand. What is planned stays for the next time. */
export function leavePlanning(world: World): void {
    setTool(world, null);
    setPlanning(world, false);
}

/**
 * Shape the terrain under `at` for `dt` seconds with the active terrain tool; `lower` turns raise into lower.
 * Starts a stroke if none is in progress (flatten then levels to the ground height here). Exported for tests.
 */
export function brushStroke(world: World, at: [number, number], dt: number, lower = false): void {
    const build = world.resource(Build);
    const map = shownMap(world);
    if (!isTerrainTool(build.tool) || !map) return;
    // Flatten levels to the ground height where the stroke began.
    build.stroke ??= startStroke(map.heights, build.tool, heightAt(map, at[0], at[1]));
    build.stroke.tool = build.tool;
    build.stroke.lower = lower;
    deformTerrain(world, at, build.brush, build.stroke, dt, earthReach(world));
}

/**
 * Switch the build tool, ending whatever the previous one was doing. Choosing the active tool turns it off. Building
 * is planned first, so taking up a tool opens the plan.
 */
export function setTool(world: World, tool: Tool): void {
    const build = world.resource(Build);
    const next = tool === build.tool || (tool === "market" && !buildsMarkets(world)) ? null : tool;
    endStroke(world);
    if (next !== null && !world.resource(Intake).sandbox) setPlanning(world, true);
    build.brushAt = null;
    build.clearing = false;
    if (next !== "field" && world.resource(Fields).mode === "drawing") cancelDrawing(world);
    if (!isRoadTool(next) && world.resource(Roads).drafting) cancelRoad(world);
    if (!isStructureTool(next) && world.resource(Structures).ghost) cancelPlacing(world);
    if (!isAreaTool(next) && world.resource(Areas).drawing) cancelArea(world);
    if (!isBarrierTool(next) && world.resource(Barriers).drawing) cancelBarrier(world);
    setGating(world, next === "gate");
    setPlanting(world, isPlantTool(next) ? next : null);
    if (next !== null) select(world, null);
    if (next === "field") startDrawing(world);
    else if (isStructureTool(next)) startPlacing(world, next);
    else if (isAreaTool(next)) startArea(world, next);
    else if (isBarrierTool(next)) startBarrier(world, next);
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

/** Something on the map that can be selected; a barrier with the id of one of its gates, or 0. */
export type Target =
    | { kind: "field" | "road" | "structure" | "area" | "vehicle" | "plot"; id: number }
    | { kind: "barrier"; id: number; gate: number };

/** Select one thing on the map (or nothing), and clear every other selection. */
export function select(world: World, target: Target | null): void {
    selectField(world, target?.kind === "field" ? target.id : 0);
    selectRoad(world, target?.kind === "road" ? target.id : 0);
    selectStructure(world, target?.kind === "structure" ? target.id : 0);
    selectArea(world, target?.kind === "area" ? target.id : 0);
    selectVehicle(world, target?.kind === "vehicle" ? target.id : 0);
    selectPlot(world, target?.kind === "plot" ? target.id : 0);
    if (target?.kind === "barrier") selectBarrier(world, target.id, target.gate);
    else selectBarrier(world, 0);
}

/** What stands or lies at a ground point: a building first, then a hedge or fence, a road, a field, an area, and the piece of land itself. */
export function targetAt(world: World, x: number, z: number): Target | null {
    const structure = structureAt(world, x, z);
    if (structure) return { kind: "structure", id: structure.id };
    const barrier = barrierAt(world, x, z, barrierReach(world));
    if (barrier) return { kind: "barrier", id: barrier.barrier.id, gate: barrier.gate?.id ?? 0 };
    const road = roadAt(world, x, z);
    if (road) return { kind: "road", id: road };
    const field = fieldAt(world, x, z);
    if (field) return { kind: "field", id: field.id };
    const area = areaAt(world, x, z);
    if (area) return { kind: "area", id: area.id };
    const plot = world.resource(Land).enforced ? plotAt(world, x, z) : null;
    return plot ? { kind: "plot", id: plot.id } : null;
}

/** Select what is at a ground point. */
export function selectAt(world: World, x: number, z: number): void {
    select(world, targetAt(world, x, z));
}

/** The vehicle seen at a canvas position, or null: one behind a building or a hill can't be picked. */
export function vehicleAt(world: World, x: number, y: number): Vehicle | null {
    const { camera } = world.resource(RtsCamera);
    const ray = camera ? screenRay(world, camera, x, y) : null;
    const hit = ray && vehicleOnRay(world, ray.origin, ray.direction);
    if (!hit) return null;
    for (const structure of world.resource(Structures).list) {
        const distance = structure.rayDistance(ray.origin, ray.direction);
        if (distance !== null && distance < hit.distance) return null;
    }
    const ground = pickAt(world, x, y);
    if (ground) {
        const [ox, oy, oz] = ray.origin;
        // A little leeway for wheels that sink into a bump.
        if (Math.hypot(ground[0] - ox, ground[1] - oy, ground[2] - oz) < hit.distance - 0.5) return null;
    }
    return hit.vehicle;
}

/** What is under a canvas position: a vehicle first, then what is at the ground point there. */
export function pickTarget(world: World, x: number, y: number): Target | null {
    const vehicle = vehicleAt(world, x, y);
    if (vehicle) return { kind: "vehicle", id: vehicle.id };
    const hit = pickAt(world, x, y);
    return hit ? targetAt(world, hit[0], hit[2]) : null;
}

/** The tool a shortcut key switches to: the first of a list, then each next one, then none. */
function cycle<T extends Tool>(list: readonly T[], tool: Tool): Tool {
    return list[list.indexOf(tool as T) + 1] ?? null;
}

/** Handle one left click at a canvas position, for the active tool. Exported for tests. */
export function buildClick(world: World, x: number, y: number): void {
    const tool = world.resource(Build).tool;
    if (tool === "field") {
        fieldClick(world, x, y);
        return;
    }
    if (isAreaTool(tool)) {
        areaClick(world, x, y);
        return;
    }
    if (isStructureTool(tool)) {
        placeStructure(world);
        if (world.resource(Structures).ghost) return;
        // Parking spaces are built in rows: the next one is in hand at once.
        if (tool !== "vehicle-barn" && PARKING_KINDS.includes(tool)) startPlacing(world, tool);
        else setTool(world, null);
        return;
    }
    const hit = pickAt(world, x, y);
    if (isRoadTool(tool)) {
        if (!hit) return;
        const roads = world.resource(Roads);
        // A curve's bend isn't on the road, so it can be anywhere.
        const { structures } = world.resource(Intake);
        if (!choosingBend(world) && (structureAt(world, hit[0], hit[2]) || structures.some((s) => s.contains(hit[0], hit[2])))) {
            roads.message = "Roads can't go through buildings";
            roads.version++;
            return;
        }
        roadClick(world, hit[0], hit[2]);
        return;
    }
    if (isBarrierTool(tool)) {
        if (hit) barrierClick(world, hit[0], hit[2]);
        return;
    }
    if (tool === "gate") {
        if (hit) placeGate(world, hit[0], hit[2], barrierReach(world));
        return;
    }
    if (isPlantTool(tool)) {
        if (hit) plantAt(world, hit[0], hit[2]);
        return;
    }
    select(world, pickTarget(world, x, y));
}

export const BuildPlugin: Plugin = {
    name: "Build",
    dependencies: [FieldsInputPlugin, AreasInputPlugin, RoadsInputPlugin, StructuresInputPlugin, BarriersInputPlugin, VegetationPlugin, PlanningPlugin, LinesPlugin],
    systems: [
        {
            name: "Build/Input",
            update(world) {
                const build = world.resource(Build);
                const roads = world.resource(Roads);
                const { keys, pointer } = world.resource(Devices);
                // A field or area closed (or cancelled with Esc) ends its tool.
                if (build.tool === "field" && world.resource(Fields).mode !== "drawing") setTool(world, null);
                if (isAreaTool(build.tool) && !world.resource(Areas).drawing) setTool(world, null);

                if (keys.pressed.has("KeyF")) setTool(world, "field");
                // These step through a kind of tool, then put it away.
                if (keys.pressed.has("KeyB")) setTool(world, cycle(PARKING_KINDS, build.tool));
                if (keys.pressed.has("KeyG")) setTool(world, cycle(ROAD_TYPE_LIST, build.tool));
                if (keys.pressed.has("KeyT")) setTool(world, cycle(TERRAIN_TOOLS, build.tool));
                if (keys.pressed.has("KeyP")) setTool(world, cycle(SURFACES, build.tool));
                if (keys.pressed.has("KeyH")) setTool(world, cycle([...BARRIER_TYPE_LIST, "gate"], build.tool));
                if (keys.pressed.has("KeyN")) setTool(world, cycle(SPECIES_LIST, build.tool));
                if (keys.pressed.has("KeyX")) setTool(world, "clear-plants");
                if (isRoadTool(build.tool) && keys.pressed.has("KeyC")) {
                    const next = (ROAD_SHAPE_LIST.indexOf(roads.shape) + 1) % ROAD_SHAPE_LIST.length;
                    setRoadShape(world, ROAD_SHAPE_LIST[next]!);
                }
                if (isTerrainTool(build.tool) || build.tool === "clear-plants") {
                    // A map of another size has another range of brush sizes.
                    const [low, high] = brushRange(world);
                    const radius = brushRadius(world);
                    if (radius < low || radius > high) setBrush(world, {});
                    // [ and ] size the brush.
                    if (keys.pressed.has("BracketLeft")) setBrush(world, { radius: brushRadius(world) / 1.25 });
                    if (keys.pressed.has("BracketRight")) setBrush(world, { radius: brushRadius(world) * 1.25 });
                }
                if (keys.pressed.has("Escape")) {
                    const barriers = world.resource(Barriers);
                    if (isRoadTool(build.tool) && roads.draft.length > 0) clearDraft(world);
                    else if (isBarrierTool(build.tool) && barriers.draft.length > 0) clearBarrierDraft(world);
                    else if (build.tool !== null) setTool(world, null);
                    else {
                        selectVehicle(world, 0);
                        selectPlot(world, 0);
                    }
                }
                if (isPlantTool(build.tool) && keys.pressed.has("Backspace")) {
                    const { active, items } = world.resource(Planning);
                    if (!active) undoPlant(world);
                    else if (items.at(-1)?.spec.kind === "plant") undoPlan(world);
                }
                if (keys.pressed.has("KeyL")) {
                    if (world.resource(Planning).active) leavePlanning(world);
                    else setPlanning(world, true);
                }

                if (pointer.buttonEvents.some((e) => e.button === "left" && e.pressed)) world.resource(Intake).gesture++;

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
                } else if (build.tool === "clear-plants") {
                    build.brushAt = cursor ? [cursor[0], cursor[2]] : null;
                    if (pointer.buttonEvents.some((e) => e.button === "left" && e.pressed)) build.clearing = true;
                    if (build.clearing && build.brushAt) clearPlants(world, build.brushAt, build.clearRadius);
                    if (!pointer.left) build.clearing = false;
                } else {
                    for (const event of pointer.buttonEvents)
                        if (event.button === "left" && event.pressed) buildClick(world, event.x, event.y);
                }

                roads.cursor = isRoadTool(build.tool) ? cursor : null;
                const barriers = world.resource(Barriers);
                barriers.cursor = isBarrierTool(build.tool) || build.tool === "gate" ? cursor : null;
                if (isPlantTool(build.tool)) aimPlant(world, cursor ? [cursor[0], cursor[2]] : null);
                const target = build.tool === null && pointer.hover ? pickTarget(world, pointer.x, pointer.y) : null;
                const hovered = (kind: Target["kind"]) => (target?.kind === kind ? target.id : 0);
                world.resource(Selection).hoveredVehicle = hovered("vehicle");
                world.resource(Structures).hovered = hovered("structure");
                barriers.hovered = hovered("barrier");
                roads.hovered = hovered("road");
                world.resource(Areas).hovered = hovered("area");
                world.resource(Land).hovered = hovered("plot");
            },
        },
        {
            name: "Build/Vehicles",
            update(world) {
                const selection = world.resource(Selection);
                const { list } = world.resource(Vehicles);
                // It may have gone since it was picked.
                if (selection.vehicle && !list.some((v) => v.id === selection.vehicle)) selection.vehicle = 0;
                for (const vehicle of list)
                    if (vehicle.id === selection.vehicle || vehicle.id === selection.hoveredVehicle)
                        outlineVehicle(world, vehicle, vehicle.id === selection.vehicle ? 4 : 2);
            },
        },
        {
            name: "Build/Brush",
            update(world) {
                const build = world.resource(Build);
                const map = shownMap(world);
                if (!build.brushAt || !map) return;
                if (build.tool === "clear-plants") {
                    ring(world, build.brushAt, build.clearRadius, BRUSH_COLORS.clear, 2);
                    return;
                }
                if (!isTerrainTool(build.tool)) return;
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

const VEHICLE_OUTLINE = 0xf2c14e;
const BRUSH_COLORS = { flatten: 0xffffff, raise: 0xf2c14e, lower: 0x6fb7ff, smooth: 0x9be37a, clear: 0xe5533d };

/** A line around a vehicle's wheels, turned and tilted with it. */
function outlineVehicle(world: World, vehicle: Vehicle, width: number): void {
    const margin = 0.3;
    const parts = vehicle.parts();
    const reach = (axis: 0 | 2, side: 1 | -1) =>
        Math.max(...parts.map((p) => side * p.offset[axis] + p.size[axis] / 2)) + margin;
    const [left, right, front, back] = [reach(0, 1), -reach(0, -1), reach(2, 1), -reach(2, -1)];
    const root = shownVehicle(world, vehicle).groundPose(world);
    const corners = ([[left, front], [right, front], [right, back], [left, back]] as const).map(
        ([x, z]): Vec3 => compose(root, { translation: [x, 0.2, z], rotation: IDENTITY, scale: 1 }).translation,
    );
    for (let i = 0; i < 4; i++)
        drawLine(world, corners[i]!, corners[(i + 1) % 4]!, VEHICLE_OUTLINE, { width, depthBias: -0.02 });
}

/** A circle draped over the terrain. */
function ring(world: World, at: readonly [number, number], radius: number, color: number, width: number): void {
    const map = shownMap(world);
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
