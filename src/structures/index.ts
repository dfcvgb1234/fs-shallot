import { MeshInstance, MeshMaterial, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { loadModels } from "../assets";
import { boxMaterial } from "../boxes";
import { Clock, ClockPlugin, MONTH, today } from "../economy/clock";
import { canAfford, formatMoney, refund, spend } from "../economy/money";
import { vehiclePrice } from "../economy/prices";
import { fieldAt, FieldsPlugin, pickAt } from "../fields";
import { type Point2, pointInPolygon } from "../fields/geometry";
import { Intake, planned } from "../planning/intake";
import { landProblem } from "../countryside/land";
import { confirmRemoval } from "../removal";
import { ANIMAL_BUILDINGS } from "../animals/buildings";
import { PRODUCTIONS } from "../production/buildings";
import { planGraph, RoadsPlugin } from "../roads";
import { RtsCamera } from "../rts-camera";
import { Terrain, TerrainPlugin } from "../terrain";
import { addVehicle, Implement, removeVehicle, type Vehicle, Vehicles, VehiclesPlugin } from "../vehicles";
import { Floors } from "../vehicles/floors";
import { VehicleBarn } from "./barn";
import { FARM_BUILDINGS } from "./farm";
import { accepts, type BayFilter, breadth, fitsIn, type Model } from "./filter";
import { Housing } from "./housing";
import { Market } from "./market";
import { Parking, PARKING_SPACES, ParkingSpace, type VehicleOrder } from "./parking";
import { WATER_BUILDINGS } from "./water";
import { SUPPLY_STORES } from "./supplies";
import { GHOST_COLORS, GHOST_OPACITY, type PartShape, partMesh, type Structure, type StructureKind } from "./structure";

export * from "./avoid";
export * from "./barn";
export * from "./dock";
export * from "./farm";
export * from "./filter";
export * from "./finished";
export * from "./housing";
export * from "./market";
export * from "./parking";
export * from "./store";
export * from "./storehouse";
export * from "./structure";
export * from "./water";
export * from "./supplies";

/** Every structure the build menu offers. */
export const STRUCTURE_TYPES: readonly (new () => Structure)[] = [VehicleBarn, ...PARKING_SPACES, ...FARM_BUILDINGS, ...SUPPLY_STORES, ...WATER_BUILDINGS, ...PRODUCTIONS, ...ANIMAL_BUILDINGS, Market];

/** What the build menu offers: each kind with its label. */
export const STRUCTURE_LIST = STRUCTURE_TYPES.map((Type) => {
    const { kind, label } = new Type();
    return { kind, label };
});

/** The kinds that machines are kept in, in the order B steps through them. */
export const PARKING_KINDS: readonly StructureKind[] = [VehicleBarn, ...PARKING_SPACES].map((Type) => new Type().kind);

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

/** A structure of a kind, not on the map yet. */
export function makeStructure(kind: StructureKind): Structure {
    const Type = STRUCTURE_TYPES.find((T) => new T().kind === kind)!;
    return new Type();
}

/** Start placing a structure: a ghost follows the cursor until a click places it. */
export function startPlacing(world: World, kind: StructureKind): void {
    cancelPlacing(world);
    const state = world.resource(Structures);
    const ghost = makeStructure(kind);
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
    const land = landProblem(world, structure.footprint(), true);
    if (land) return land;
    const heights = structure.groundSamples(world);
    if (Math.min(...heights) < 0.1) return "Can't build in water";
    if (Math.max(...heights) - Math.min(...heights) > structure.maxSlope) return "The ground is too steep";
    const site = structure.siteProblem(world);
    if (site) return site;
    const roads = planGraph(world);
    const plan = world.resource(Intake);
    const others = [...world.resource(Structures).list, ...plan.structures].filter((s) => s !== structure);
    // Parking spaces stand side by side; everything else keeps a meter apart.
    const gap = (other: Structure) => (structure instanceof ParkingSpace && other instanceof ParkingSpace ? -0.1 : 1);
    // Sample the footprint every couple of meters.
    const steps = (length: number) => Math.max(2, Math.ceil(length / 2));
    const nu = steps(structure.width);
    const nv = steps(structure.depth);
    for (let i = 0; i <= nu; i++)
        for (let j = 0; j <= nv; j++) {
            const [x, z] = structure.toWorld((i / nu - 0.5) * structure.width, (j / nv - 0.5) * structure.depth);
            if (fieldAt(world, x, z) || plan.fields.some((f) => pointInPolygon(x, z, f.points))) return "Overlaps a field";
            if (roads.surfaceDistance(x, z) < 0) return "Overlaps a road";
            if (others.some((s) => s.contains(x, z, gap(s)))) return "Overlaps another building";
        }
    return null;
}

/** Meters from its place in a row at which a parking space being placed jumps into it. */
const SNAP = 3.5;

/** Where a parking space near `at` would stand in line with one that is there already, or null. */
function besideSpace(world: World, space: ParkingSpace, at: Point2): { position: Point2; heading: number } | null {
    const spaces = [...world.resource(Structures).list, ...world.resource(Intake).structures].filter((s) => s instanceof ParkingSpace);
    let best: { position: Point2; heading: number } | null = null;
    let nearest = SNAP;
    for (const other of spaces)
        for (const side of [-1, 1]) {
            // Fronts in line, whatever their depths.
            const position = other.toWorld((side * (other.width + space.width)) / 2, (other.depth - space.depth) / 2);
            const distance = Math.hypot(position[0] - at[0], position[1] - at[1]);
            if (distance >= nearest || spaces.some((s) => s.contains(...position))) continue;
            nearest = distance;
            best = { position, heading: other.heading };
        }
    return best;
}

/** Move the ghost to a ground point and check it. A parking space joins the row it is next to. */
export function moveGhost(world: World, at: Point2 | null): void {
    const state = world.resource(Structures);
    const ghost = state.ghost;
    if (!ghost) return;
    const row = at && ghost instanceof ParkingSpace ? besideSpace(world, ghost, at) : null;
    ghost.heading = row?.heading ?? state.heading;
    ghost.position = row?.position ?? at ?? [0, -1e4];
    const problem = at ? placementProblem(world, ghost) : "Point at the ground";
    ghost.setGhostValid(world, problem === null);
    ghost.sync(world);
    if ((problem ?? "") !== state.problem) {
        state.problem = problem ?? "";
        changed(world);
    }
}

/** Put a structure on the map: finished, or with `construction` a building site. */
export function addStructure(world: World, kind: StructureKind, position: Point2, heading: number, construction: number | null = null): Structure {
    const state = world.resource(Structures);
    const structure = makeStructure(kind);
    structure.id = state.nextId++;
    structure.name = `${structure.label} ${structure.id}`;
    structure.position = [...position];
    structure.heading = heading;
    structure.construction = construction;
    structure.spawn(world);
    state.list.push(structure);
    changed(world);
    return structure;
}

/** Show how far a building site has come; null finishes it. */
export function setConstruction(world: World, structure: Structure, construction: number | null): void {
    structure.construction = construction;
    if (construction === null && structure.asset) {
        // From the parts it was built of to its model.
        structure.despawn(world);
        structure.spawn(world);
    } else structure.sync(world);
    if (construction === null) changed(world);
}

/**
 * Build the ghost where it stands. Returns the new structure, or null (see `problem`), also when it went into the
 * plan. Placing ends.
 */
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
    const { kind, position, heading } = ghost;
    cancelPlacing(world);
    if (planned(world, { kind: "structure", structure: kind, position, heading })) return null;
    const structure = addStructure(world, kind, position, heading);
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
    if (structure?.public) return `This ${structure.label.toLowerCase()} isn't yours`;
    if (structure instanceof Parking && structure.bays.some((v) => v?.task))
        return structure.bayCount > 1 ? "A machine kept here is out working" : "The machine kept here is out working";
    if (structure instanceof Housing && structure.residents.length) return "Workers live here";
    return null;
}

/** Remove a structure and the vehicles parked in it. Refused while one of them is out working. */
export function deleteStructure(world: World, id: number): boolean {
    const state = world.resource(Structures);
    const structure = state.list.find((s) => s.id === id);
    if (!structure || deleteProblem(world, id)) return false;
    if (structure instanceof Parking) {
        for (const vehicle of structure.bays) if (vehicle) removeVehicle(world, vehicle);
        // What was on its way is sent back.
        for (const order of structure.orders) if (order) refund(world, order.cost, order.loan);
    }
    structure.despawn(world);
    state.list = state.list.filter((s) => s !== structure);
    if (state.selected === id) state.selected = 0;
    changed(world);
    return true;
}

/** Where a machine stands in a bay: facing out, or for a combine's header facing in. */
function stand(parking: Parking, bay: number, vehicle: Vehicle): void {
    const { at, heading } = parking.bayPose(bay);
    vehicle.place(at, vehicle instanceof Implement && vehicle.noseIn ? heading + Math.PI : heading);
}

/** Put a vehicle or implement back in its bay. */
export function parkVehicle(world: World, vehicle: Vehicle): void {
    const parking = homeParking(world, vehicle);
    if (!parking || !vehicle.home) return;
    stand(parking, vehicle.home.bay, vehicle);
    vehicle.drive([]);
    vehicle.task = null;
    vehicle.engaged = false;
    vehicle.onMove = null;
    vehicle.sync(world);
    changed(world);
}

/** One bay of a parking. */
export interface BayRef {
    parking: Parking;
    bay: number;
}

/** Everything machines can be kept in, building sites included. */
export const parkings = (world: World): Parking[] => world.resource(Structures).list.filter((s): s is Parking => s instanceof Parking);

/** Whether nothing belongs in a bay, is on order for it, or still stands in it on its way out. */
export function bayFree(world: World, { parking, bay }: BayRef): boolean {
    if (parking.bays[bay] !== null || parking.orders[bay] !== null) return false;
    return !world.resource(Vehicles).list.some((v) => parking.bayAt(...v.position) === bay);
}

/** Whether a bay can be given to a kind of machine: free, big enough, and meant for it. */
const takes = (world: World, ref: BayRef, vehicle: Vehicle): boolean =>
    accepts(ref.parking.filters[ref.bay]!, vehicle.model) && fitsIn(ref.parking, vehicle) && bayFree(world, ref);

/** Every bay a kind of machine could be given now. */
export function openBays(world: World, vehicle: Vehicle): BayRef[] {
    return parkings(world).flatMap((parking) => parking.bays.map((_, bay) => ({ parking, bay })).filter((ref) => takes(world, ref, vehicle)));
}

/**
 * A bay for a new machine: at random among those with the narrowest filter that lets it in, so that bays meant
 * for tractors fill up before ones meant for anything, even if less than that fits in one. Bays that are finished go
 * before ones being built.
 */
export function pickBay(world: World, vehicle: Vehicle, random = Math.random): BayRef | null {
    const rank = ({ parking, bay }: BayRef) => (parking.construction === null ? 0 : 1000) + (parking.filters[bay] === null ? 500 : 0) + breadth(parking, bay);
    const open = openBays(world, vehicle).map((ref) => ({ ref, rank: rank(ref) }));
    const best = Math.min(...open.map((o) => o.rank));
    const choice = open.filter((o) => o.rank === best);
    return choice[Math.floor(random() * choice.length)]?.ref ?? null;
}

/** Say what may be kept in a bay. Something on order that no longer may goes to another bay if one is free. */
export function setFilter(world: World, { parking, bay }: BayRef, filter: BayFilter): void {
    parking.filters[bay] = filter;
    const order = parking.orders[bay];
    if (order) {
        const vehicle = new order.Model();
        const other = accepts(filter, vehicle.model) ? null : pickBay(world, vehicle);
        if (other) {
            parking.orders[bay] = null;
            other.parking.orders[other.bay] = order;
        }
    }
    changed(world);
}

/** Make a bay a machine's own, giving up the one it had. */
export function assignBay(world: World, vehicle: Vehicle, { parking, bay }: BayRef): void {
    const old = homeParking(world, vehicle);
    if (old && old.bays[vehicle.home!.bay] === vehicle) old.bays[vehicle.home!.bay] = null;
    vehicle.home = { parking: parking.id, bay };
    parking.bays[bay] = vehicle;
    changed(world);
}

/**
 * Put a new machine in the first free bay of a parking that takes it, at once and for free (see `orderVehicle`
 * for buying one). Returns it, or null when there is none.
 */
export function buyVehicle(world: World, parking: Parking, Model: Model): Vehicle | null {
    const vehicle = new Model();
    const bay = parking.bays.findIndex((_, i) => takes(world, { parking, bay: i }, vehicle));
    return bay < 0 ? null : fillBay(world, { parking, bay }, vehicle);
}

/** Take a parked machine out of the game. Returns false while it is out working. */
export function scrapVehicle(world: World, vehicle: Vehicle): boolean {
    if (vehicle.task !== null) return false;
    const parking = homeParking(world, vehicle);
    if (parking && parking.bays[vehicle.home!.bay] === vehicle) parking.bays[vehicle.home!.bay] = null;
    removeVehicle(world, vehicle);
    changed(world);
    return true;
}

function fillBay(world: World, ref: BayRef, vehicle: Vehicle): Vehicle {
    vehicle.boughtAt = today(world);
    assignBay(world, vehicle, ref);
    stand(ref.parking, ref.bay, vehicle);
    addVehicle(world, vehicle);
    return vehicle;
}

/** Why there is no place to order a machine for, whatever it costs, or null. */
export function spaceProblem(world: World, Model: Model, bay: BayRef | null = null): string | null {
    const vehicle = new Model();
    if (bay) {
        const { parking } = bay;
        if (!parkings(world).includes(parking)) return "That space is gone";
        if (!fitsIn(parking, vehicle)) return "It is too big for that space";
        if (!accepts(parking.filters[bay.bay]!, vehicle.model)) return "That space is set to other machines";
        if (!bayFree(world, bay)) return "That space is taken";
    } else if (!openBays(world, vehicle).length) {
        const all = parkings(world).flatMap((parking) => parking.filters.map((filter) => ({ parking, filter })));
        if (!all.length) return "Build a parking space or a vehicle barn first";
        const big = all.filter(({ parking }) => fitsIn(parking, vehicle));
        if (!big.length) return vehicle.category === "header" ? "No space is wide enough: build a header space" : "No space is big enough: build a large one";
        return big.some(({ filter }) => accepts(filter, vehicle.model)) ? "Every space for it is taken" : "No space is set to take it";
    }
    return null;
}

/** Why a machine can't be ordered now, for a bay or for whichever takes it, or null. */
export function orderProblem(world: World, Model: Model, bay: BayRef | null = null): string | null {
    const problem = spaceProblem(world, Model, bay);
    if (problem) return problem;
    const { cost } = vehiclePrice(new Model());
    return world.resource(Intake).sandbox || canAfford(world, cost) ? null : `You can't afford it: it costs ${formatMoney(cost)}`;
}

/** Buy a machine: it is paid now, a bay is kept for it (see `pickBay`), and it is delivered there later. `loan` is the one that pays for it. */
export function orderVehicle(world: World, Model: Model, bay: BayRef | null = null, random = Math.random, loan?: number): BayRef | null {
    const vehicle = new Model();
    if (orderProblem(world, Model, bay)) return null;
    const { cost, months } = world.resource(Intake).sandbox ? { cost: 0, months: 0 } : vehiclePrice(vehicle);
    const ref = bay ?? pickBay(world, vehicle, random);
    if (!ref || !spend(world, cost)) return null;
    const order: VehicleOrder = { Model, cost, arrives: world.resource(Clock).elapsed + months * MONTH, loan };
    ref.parking.orders[ref.bay] = order;
    changed(world);
    return ref;
}

/** Bring the machines that are due. */
export function deliverVehicles(world: World): void {
    const now = world.resource(Clock).elapsed;
    // What comes before the building is finished waits for it.
    for (const parking of parkings(world)) {
        if (parking.construction !== null) continue;
        for (const [bay, order] of parking.orders.entries()) {
            if (!order || order.arrives > now) continue;
            parking.orders[bay] = null;
            fillBay(world, { parking, bay }, new order.Model()).loan = order.loan;
        }
    }
}

/** What a machine is kept in. */
export function homeParking(world: World, vehicle: Vehicle): Parking | null {
    const { home } = vehicle;
    const parking = home && world.resource(Structures).list.find((s) => s.id === home.parking);
    return parking instanceof Parking ? parking : null;
}

/** Meters across a square of the grid that structures are looked up in by where they stand. */
const SQUARE = 32;
const squareOf = (x: number, z: number) => Math.floor(x / SQUARE) * 65_536 + Math.floor(z / SQUARE);

const FloorGrid = { create: () => ({ version: -1, time: -1, list: null as Structure[] | null, count: 0, squares: new Map<number, Structure[]>() }) };

/** The height of the floor at a point, or null where no structure stands. The first one built counts. */
function floorAt(world: World, x: number, z: number): number | null {
    const grid = world.resource(FloorGrid);
    const { list, version } = world.resource(Structures);
    const time = world.time.realElapsed;
    if (grid.version !== version || grid.time !== time || grid.list !== list || grid.count !== list.length) {
        Object.assign(grid, { version, time, list, count: list.length });
        grid.squares.clear();
        for (const s of list) {
            const reach = Math.hypot(s.width, s.depth) / 2 + 1;
            for (let i = Math.floor((s.position[0] - reach) / SQUARE); i <= Math.floor((s.position[0] + reach) / SQUARE); i++)
                for (let j = Math.floor((s.position[1] - reach) / SQUARE); j <= Math.floor((s.position[1] + reach) / SQUARE); j++) {
                    const key = i * 65_536 + j;
                    const there = grid.squares.get(key);
                    if (there) there.push(s);
                    else grid.squares.set(key, [s]);
                }
        }
    }
    return grid.squares.get(squareOf(x, z))?.find((s) => s.contains(x, z, 0.4))?.floor ?? null;
}

export const StructuresPlugin: Plugin = {
    name: "Structures",
    dependencies: [ClockPlugin, TerrainPlugin, FieldsPlugin, RoadsPlugin, VehiclesPlugin],
    initialize(world) {
        // Vehicles stand on structure floors.
        world.resource(Floors).push((x, z) => floorAt(world, x, z));
        world.resource(RtsCamera).wheelClaims.push(wheelTurnsStructure);
        // Register the materials and meshes now, so their pipelines compile at warm-up rather than when the
        // first building or ghost appears.
        const shapes = new Set<PartShape>(["box"]);
        for (const Type of STRUCTURE_TYPES)
            for (const part of new Type().parts()) {
                boxMaterial(world, part.color, part.opacity);
                shapes.add(part.shape ?? "box");
            }
        for (const color of GHOST_COLORS) {
            const material = boxMaterial(world, color, GHOST_OPACITY);
            for (const shape of shapes) {
                const warm = world.create();
                world.add(warm, Transform, { translation: [0, -1000, 0], scale: [0.01, 0.01, 0.01] });
                world.add(warm, MeshInstance, partMesh(world, shape));
                world.add(warm, MeshMaterial, material);
            }
        }
        return loadModels(world, STRUCTURE_TYPES.map((Type) => new Type().asset), "building");
    },
    systems: [
        { name: "Structures/Deliver", update: deliverVehicles },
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
                } else if (state.selected && keys.pressed.has("Delete")) {
                    if (confirmRemoval(world, `structure ${state.selected}`)) deleteStructure(world, state.selected);
                } else if (state.selected && keys.pressed.has("Escape")) selectStructure(world, 0);
            },
        },
        {
            name: "Structures/Sync",
            update(world) {
                const state = world.resource(Structures);
                // Vehicles back from a trip go back in their bays.
                for (const vehicle of world.resource(Vehicles).list)
                    if (vehicle.home && vehicle.task && !vehicle.moving && !vehicle.engaged) parkVehicle(world, vehicle);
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
