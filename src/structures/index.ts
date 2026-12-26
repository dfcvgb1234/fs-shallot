import { MeshInstance, MeshMaterial, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { boxMaterial } from "../boxes";
import { fieldAt, FieldsPlugin, pickAt } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Roads, RoadsPlugin } from "../roads";
import { RtsCamera } from "../rts-camera";
import { Terrain, TerrainPlugin } from "../terrain";
import { addVehicle, removeVehicle, type Vehicle, type VehicleCategory, Vehicles, VehiclesPlugin } from "../vehicles";
import { Floors } from "../vehicles/vehicle";
import { VehicleBarn } from "./barn";
import { FARM_BUILDINGS } from "./farm";
import { type PartShape, partMesh, type Structure, type StructureKind } from "./structure";

export * from "./barn";
export * from "./farm";
export * from "./structure";

/** Every structure the build menu offers. */
export const STRUCTURE_TYPES: readonly (new () => Structure)[] = [VehicleBarn, ...FARM_BUILDINGS];

/** What the build menu offers: each kind with its label. */
export const STRUCTURE_LIST = STRUCTURE_TYPES.map((Type) => {
    const { kind, label } = new Type();
    return { kind, label };
});

/** Radians a press of R turns the structure being placed. */
export const ROTATE_STEP = Math.PI / 12;

/** Radians a pixel of Ctrl+wheel turns the structure being placed: about 5° a notch. */
const WHEEL_TURN = Math.PI / 36 / 100;
/** Share of the wheel's remaining turn made each frame at 60 fps. */
const TURN_SMOOTHING = 0.25;

export const Structures = {
    create: () => ({
        list: [] as Structure[],
        nextId: 1,
        /** id of the selected structure, or 0 */
        selected: 0,
        /** id of the structure under the cursor, or 0 */
        hovered: 0,
        /** the structure being placed, drawn as a ghost under the cursor */
        ghost: null as Structure | null,
        /** heading the next structure is placed at */
        heading: 0,
        /** radians the wheel has still to turn the ghost, eased into `heading` */
        turning: 0,
        /** why the ghost can't be placed where it is, or "" */
        problem: "",
        /** bumped on any change the UI should show */
        version: 0,
        terrainVersion: -1,
        terrainShape: -1,
    }),
};

function changed(world: World): void {
    world.resource(Structures).version++;
}

function create(kind: StructureKind): Structure {
    const Type = STRUCTURE_TYPES.find((T) => new T().kind === kind)!;
    return new Type();
}

/** Start placing a structure: a ghost follows the cursor until a click places it. */
export function startPlacing(world: World, kind: StructureKind): void {
    cancelPlacing(world);
    const state = world.resource(Structures);
    const ghost = create(kind);
    ghost.ghost = { valid: true };
    ghost.heading = state.heading;
    ghost.position = [0, -1e4];
    ghost.spawn(world);
    state.ghost = ghost;
    state.selected = 0;
    changed(world);
}

export function cancelPlacing(world: World): void {
    const state = world.resource(Structures);
    if (!state.ghost) return;
    state.ghost.despawn(world);
    state.ghost = null;
    state.turning = 0;
    state.problem = "";
    changed(world);
}

/** Why a structure can't stand where it is, or null if it can. */
export function placementProblem(world: World, structure: Structure): string | null {
    const map = world.resource(Terrain).map;
    if (!map) return "No terrain";
    const half = map.settings.size / 2;
    if (structure.footprint().some(([x, z]) => Math.abs(x) > half - 2 || Math.abs(z) > half - 2))
        return "Too close to the edge of the map";
    const heights = structure.groundSamples(world);
    if (Math.min(...heights) < 0.1) return "Can't build in water";
    if (Math.max(...heights) - Math.min(...heights) > structure.maxSlope) return "The ground is too steep";
    const roads = world.resource(Roads).graph;
    const others = world.resource(Structures).list.filter((s) => s !== structure);
    // Sample the footprint every couple of meters.
    const steps = (length: number) => Math.max(2, Math.ceil(length / 2));
    const nu = steps(structure.width);
    const nv = steps(structure.depth);
    for (let i = 0; i <= nu; i++)
        for (let j = 0; j <= nv; j++) {
            const [x, z] = structure.toWorld((i / nu - 0.5) * structure.width, (j / nv - 0.5) * structure.depth);
            if (fieldAt(world, x, z)) return "Overlaps a field";
            if (roads.surfaceDistance(x, z) < 0) return "Overlaps a road";
            if (others.some((s) => s.contains(x, z, 1))) return "Overlaps another building";
        }
    return null;
}

/** Move the ghost to a ground point and check it. */
export function moveGhost(world: World, at: Point2 | null): void {
    const state = world.resource(Structures);
    const ghost = state.ghost;
    if (!ghost) return;
    ghost.heading = state.heading;
    ghost.position = at ?? [0, -1e4];
    const problem = at ? placementProblem(world, ghost) : "Point at the ground";
    ghost.setGhostValid(world, problem === null);
    ghost.sync(world);
    if ((problem ?? "") !== state.problem) {
        state.problem = problem ?? "";
        changed(world);
    }
}

/** Build the ghost where it stands. Returns the new structure, or null (see `problem`). Placing ends. */
export function placeStructure(world: World): Structure | null {
    const state = world.resource(Structures);
    const ghost = state.ghost;
    if (!ghost) return null;
    const problem = placementProblem(world, ghost);
    if (problem) {
        state.problem = problem;
        changed(world);
        return null;
    }
    const structure = create(ghost.kind);
    structure.id = state.nextId++;
    structure.name = `${structure.label} ${structure.id}`;
    structure.position = [...ghost.position];
    structure.heading = ghost.heading;
    structure.spawn(world);
    state.list.push(structure);
    cancelPlacing(world);
    state.selected = structure.id;
    changed(world);
    return structure;
}

export function rotatePlacing(world: World, steps = 1): void {
    const state = world.resource(Structures);
    state.heading = (state.heading + steps * ROTATE_STEP) % (Math.PI * 2);
    if (state.ghost) moveGhost(world, state.ghost.position[1] < -1e3 ? null : state.ghost.position);
}

/** Whether the wheel turns the structure being placed (Ctrl held) rather than zooming the camera. */
export function wheelTurnsStructure(world: World): boolean {
    const { held } = world.resource(Devices).keys;
    return world.resource(Structures).ghost !== null && (held.has("ControlLeft") || held.has("ControlRight"));
}

/** Take this frame's Ctrl+wheel and ease the heading by it. Scrolling up turns the way R does. */
export function turnWithWheel(world: World, dt: number): void {
    const state = world.resource(Structures);
    if (wheelTurnsStructure(world)) state.turning -= world.resource(Devices).pointer.scroll * WHEEL_TURN;
    if (state.turning === 0) return;
    const left = state.turning * (1 - TURN_SMOOTHING) ** (dt * 60);
    const rest = Math.abs(left) < 1e-4 ? 0 : left;
    state.heading = (state.heading + state.turning - rest) % (Math.PI * 2);
    state.turning = rest;
}

export function structureAt(world: World, x: number, z: number): Structure | null {
    return world.resource(Structures).list.find((s) => s.contains(x, z)) ?? null;
}

export function selectStructure(world: World, id: number): void {
    const state = world.resource(Structures);
    if (state.selected === id) return;
    state.selected = id;
    changed(world);
}

export function renameStructure(world: World, id: number, name: string): void {
    const structure = world.resource(Structures).list.find((s) => s.id === id);
    const trimmed = name.trim();
    if (!structure || !trimmed) return;
    structure.name = trimmed;
    changed(world);
}

/** Why a structure can't be removed now, or null. */
export function deleteProblem(world: World, id: number): string | null {
    const structure = world.resource(Structures).list.find((s) => s.id === id);
    if (structure instanceof VehicleBarn && structure.bays.some((v) => v?.task))
        return "A vehicle from this barn is out working";
    return null;
}

/** Remove a structure and the vehicles parked in it. Refused while one of them is out working. */
export function deleteStructure(world: World, id: number): boolean {
    const state = world.resource(Structures);
    const structure = state.list.find((s) => s.id === id);
    if (!structure || deleteProblem(world, id)) return false;
    if (structure instanceof VehicleBarn) for (const vehicle of structure.bays) if (vehicle) removeVehicle(world, vehicle);
    structure.despawn(world);
    state.list = state.list.filter((s) => s !== structure);
    if (state.selected === id) state.selected = 0;
    changed(world);
    return true;
}

/** Put a vehicle back in its bay, parked facing out. */
export function parkVehicle(world: World, vehicle: Vehicle): void {
    const home = vehicle.home;
    const barn = home && world.resource(Structures).list.find((s) => s.id === home.barn);
    if (!(barn instanceof VehicleBarn) || !home) return;
    const { at, heading } = barn.bayPose(home.bay);
    vehicle.place(at, heading);
    vehicle.drive([]);
    vehicle.task = null;
    vehicle.onMove = null;
    vehicle.sync(world);
    changed(world);
}

/** Buy a vehicle into the first free bay of a barn (free for now). Returns it, or null when the barn is full. */
export function buyVehicle(world: World, barn: VehicleBarn, Model: new () => Vehicle): Vehicle | null {
    const bay = barn.freeBay();
    if (bay < 0) return null;
    const vehicle = new Model();
    vehicle.home = { barn: barn.id, bay };
    barn.bays[bay] = vehicle;
    const { at, heading } = barn.bayPose(bay);
    vehicle.place(at, heading);
    addVehicle(world, vehicle);
    changed(world);
    return vehicle;
}

/** A parked vehicle of a category, from the barn nearest `near`; null if there is none. */
export function idleVehicle(
    world: World,
    category: VehicleCategory,
    near: Point2,
): { vehicle: Vehicle; barn: VehicleBarn; bay: number } | null {
    let best: { vehicle: Vehicle; barn: VehicleBarn; bay: number } | null = null;
    let bestDistance = Infinity;
    for (const structure of world.resource(Structures).list) {
        if (!(structure instanceof VehicleBarn)) continue;
        const distance = Math.hypot(structure.position[0] - near[0], structure.position[1] - near[1]);
        if (distance >= bestDistance) continue;
        const bay = structure.bays.findIndex((v) => v?.category === category && !v.task);
        if (bay < 0) continue;
        best = { vehicle: structure.bays[bay]!, barn: structure, bay };
        bestDistance = distance;
    }
    return best;
}

/** The barn a vehicle belongs to. */
export function homeBarn(world: World, vehicle: Vehicle): VehicleBarn | null {
    const home = vehicle.home;
    const barn = home && world.resource(Structures).list.find((s) => s.id === home.barn);
    return barn instanceof VehicleBarn ? barn : null;
}

export const StructuresPlugin: Plugin = {
    name: "Structures",
    dependencies: [TerrainPlugin, FieldsPlugin, RoadsPlugin, VehiclesPlugin],
    initialize(world) {
        // Vehicles stand on structure floors.
        world.resource(Floors).push((x, z) => {
            for (const s of world.resource(Structures).list) if (s.contains(x, z, 0.4)) return s.floor;
            return null;
        });
        world.resource(RtsCamera).wheelClaims.push(wheelTurnsStructure);
        // Register the materials and meshes now, so their pipelines compile at warm-up rather than when the
        // first building or ghost appears.
        const shapes = new Set<PartShape>(["box"]);
        for (const Type of STRUCTURE_TYPES)
            for (const part of new Type().parts()) {
                boxMaterial(world, part.color, part.opacity);
                shapes.add(part.shape ?? "box");
            }
        for (const valid of [true, false]) {
            const material = boxMaterial(world, valid ? [0.35, 0.85, 0.4] : [0.9, 0.25, 0.2], 0.45);
            for (const shape of shapes) {
                const warm = world.create();
                world.add(warm, Transform, { translation: [0, -1000, 0], scale: [0.01, 0.01, 0.01] });
                world.add(warm, MeshInstance, partMesh(world, shape));
                world.add(warm, MeshMaterial, material);
            }
        }
    },
    systems: [
        {
            name: "Structures/Input",
            update(world) {
                const state = world.resource(Structures);
                const { keys, pointer } = world.resource(Devices);
                if (state.ghost) {
                    if (keys.pressed.has("KeyR")) rotatePlacing(world, keys.held.has("ShiftLeft") || keys.held.has("ShiftRight") ? -1 : 1);
                    turnWithWheel(world, Math.min(world.time.deltaTime, 0.1));
                    const cursor = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
                    moveGhost(world, cursor ? [cursor[0], cursor[2]] : null);
                } else if (state.selected && keys.pressed.has("Delete")) deleteStructure(world, state.selected);
                else if (state.selected && keys.pressed.has("Escape")) selectStructure(world, 0);
            },
        },
        {
            name: "Structures/Sync",
            update(world) {
                const state = world.resource(Structures);
                // Vehicles back from a trip go back in their bays.
                for (const vehicle of world.resource(Vehicles).list)
                    if (vehicle.home && vehicle.task && !vehicle.moving) parkVehicle(world, vehicle);
                const terrain = world.resource(Terrain);
                if (state.terrainShape !== terrain.shape) {
                    // Edited ground: buildings settle onto it, and parked vehicles with them.
                    state.terrainShape = terrain.shape;
                    for (const structure of state.list) structure.sync(world);
                    for (const vehicle of world.resource(Vehicles).list)
                        if (!vehicle.task && vehicle.home) parkVehicle(world, vehicle);
                }
                if (state.terrainVersion === terrain.version) return;
                state.terrainVersion = terrain.version;
                // New ground: stand everything on it again, and bring parked vehicles back to their bays.
                for (const structure of state.list) structure.sync(world);
                for (const vehicle of world.resource(Vehicles).list) if (!vehicle.task && vehicle.home) parkVehicle(world, vehicle);
            },
        },
    ],
};
