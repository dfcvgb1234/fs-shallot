import type { Plugin, World } from "@dylanebert/shallot";
import { Clock, ClockPlugin, MONTH, today } from "../economy/clock";
import { canAfford, formatMoney, refund, spend } from "../economy/money";
import { buyingPrice } from "../economy/difficulty";
import { vehiclePrice } from "../economy/prices";
import { fieldAt, FieldsPlugin } from "../fields";
import { type Point2, pointInPolygon } from "../fields/geometry";
import { Intake, planned } from "../planning/intake";
import { landProblem } from "../countryside/land";
import { ANIMAL_BUILDINGS } from "../animals/buildings";
import { PRODUCTIONS } from "../production/buildings";
import { planGraph, Roads, RoadsPlugin } from "../roads";
import { chance } from "../sim/chance";
import { Terrain, TerrainPlugin } from "../terrain";
import { addVehicle, Harvester, Header, removeVehicle, type Vehicle, Vehicles, VehiclesPlugin } from "../vehicles";
import { Floors } from "../vehicles/floors";
import { deckAt } from "../roads/bridges";
import { CombineBarn, VehicleBarn } from "./barn";
import { FARM_BUILDINGS } from "./farm";
import { Compartment, FlatStorage, LoadingPlace } from "./flat-storage";
import { accepts, type BayFilter, breadth, fitsIn, type Model } from "./filter";
import { Housing } from "./housing";
import { Market } from "./market";
import { Parking, PARKING_SPACES, type VehicleOrder } from "./parking";
import { WATER_BUILDINGS } from "./water";
import { SUPPLY_STORES } from "./supplies";
import type { Structure, StructureKind } from "./structure";

export * from "./avoid";
export * from "./barn";
export * from "./dock";
export * from "./farm";
export * from "./filter";
export * from "./finished";
export * from "./flat-storage";
export * from "./housing";
export * from "./market";
export * from "./parking";
export * from "./store";
export * from "./storehouse";
export * from "./structure";
export * from "./water";
export * from "./supplies";

/** Every structure the build menu offers. */
export const STRUCTURE_TYPES: readonly (new () => Structure)[] = [VehicleBarn, ...PARKING_SPACES, CombineBarn, ...FARM_BUILDINGS, FlatStorage, ...SUPPLY_STORES, ...WATER_BUILDINGS, ...PRODUCTIONS, ...ANIMAL_BUILDINGS, Market];

/** What the build menu offers: each kind with its label. */
export const STRUCTURE_LIST = STRUCTURE_TYPES.map((Type) => {
    const { kind, label } = new Type();
    return { kind, label };
});

/** The kinds that machines are kept in, in the order B steps through them. */
export const PARKING_KINDS: readonly StructureKind[] = [VehicleBarn, ...PARKING_SPACES, CombineBarn].map((Type) => new Type().kind);

/** Those of them that are built in rows. */
export const ROW_KINDS: readonly StructureKind[] = PARKING_SPACES.map((Type) => new Type()).filter((space) => space.inRows).map((space) => space.kind);

/** Whether a structure is a parking space that joins others in a row. */
export const inRow = (structure: Structure): structure is Parking => structure instanceof Parking && structure.inRows;

export const Structures = {
    create: () => ({
        list: [] as Structure[],
        nextId: 1,
        /** the bay that the last machine was ordered for */
        orderedFor: null as BayRef | null,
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
    const gap = (other: Structure) => (inRow(structure) && inRow(other) ? -0.1 : 1);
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
export function besideSpace(world: World, space: Parking, at: Point2): { position: Point2; heading: number } | null {
    const spaces = [...world.resource(Structures).list, ...world.resource(Intake).structures].filter(inRow);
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

/** Put a structure on the map: finished, or with `construction` a building site. */
export function addStructure(world: World, kind: StructureKind, position: Point2, heading: number, construction: number | null = null): Structure {
    const state = world.resource(Structures);
    const structure = makeStructure(kind);
    structure.id = state.nextId++;
    structure.name = `${structure.label} ${structure.id}`;
    structure.position = [...position];
    structure.heading = heading;
    structure.construction = construction;
    if (structure instanceof Market) structure.setPrices(chance(world, "market"));
    structure.settle(world);
    state.list.push(structure);
    changed(world);
    return structure;
}

/** Put up a building where the player placed it, or put it into the plan. Returns why it can't be, or "". */
export function layStructure(world: World, kind: StructureKind, position: Point2, heading: number): string {
    const structure = Object.assign(makeStructure(kind), { position, heading });
    const problem = placementProblem(world, structure);
    if (problem) return problem;
    if (!planned(world, { kind: "structure", structure: kind, position, heading })) addStructure(world, kind, position, heading);
    return "";
}

/** Show how far a building site has come; null finishes it. */
export function setConstruction(world: World, structure: Structure, construction: number | null): void {
    structure.construction = construction;
    structure.settle(world);
    if (construction === null) changed(world);
}

export function structureAt(world: World, x: number, z: number): Structure | null {
    return world.resource(Structures).list.find((s) => s.contains(x, z)) ?? null;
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
        return structure.bays.length > 1 ? "A machine kept here is out working" : "The machine kept here is out working";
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
    state.list = state.list.filter((s) => s !== structure);
    changed(world);
    return true;
}

/** Put a machine where it stands in a bay, facing out. */
function stand(parking: Parking, bay: number, vehicle: Vehicle): void {
    const { at, heading } = parking.bayPose(bay, vehicle);
    vehicle.place(at, heading);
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
    changed(world);
}

/** Whether a building, or the one it is a section of, is still there and finished. */
export function stillStands(world: World, structure: Structure): boolean {
    if (structure.construction !== null) return false;
    const { list } = world.resource(Structures);
    const building = structure instanceof Compartment || structure instanceof LoadingPlace ? structure.building : structure;
    return list.includes(building) && (building === structure || building.sections.includes(structure));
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

/** What is kept with a machine in a bay, or on order to be. */
function partnerIn({ parking, bay }: BayRef): Vehicle | null {
    const other = parking.partnerOf(bay);
    if (other === null) return null;
    const order = parking.orders[other];
    return parking.bays[other] ?? (order ? new order.Model() : null);
}

/** Why a combine and a header can't be kept together, for the one that is to join the other in a bay, or null. */
export function pairProblem(ref: BayRef, vehicle: Vehicle): string | null {
    const partner = partnerIn(ref);
    if (partner instanceof Harvester && vehicle instanceof Header && !partner.canTow(vehicle)) return partner.detachable ? "It is too wide for the combine in that bay" : "The combine in that bay keeps the header it has";
    if (partner instanceof Header && vehicle instanceof Harvester && !vehicle.canTow(partner)) return "It can't take the header in that bay";
    return null;
}

/** The header kept behind a combine, there or out working, or null. */
export function headerOf(world: World, combine: Harvester): Header | null {
    const parking = homeParking(world, combine);
    const partner = parking && parking.partnerOf(combine.home!.bay);
    const header = partner === null ? null : parking!.bays[partner];
    return header instanceof Header && combine.canTow(header) ? header : null;
}

/** Whether a bay can be given to a kind of machine: free, big enough, meant for it, and with nothing behind or before it that it doesn't go with. */
const takes = (world: World, ref: BayRef, vehicle: Vehicle): boolean =>
    accepts(ref.parking.filters[ref.bay]!, vehicle.model) && fitsIn(ref.parking, vehicle, ref.bay) && pairProblem(ref, vehicle) === null && bayFree(world, ref);

/** Every bay a kind of machine could be given now. */
export function openBays(world: World, vehicle: Vehicle): BayRef[] {
    return parkings(world).flatMap((parking) => parking.bays.map((_, bay) => ({ parking, bay })).filter((ref) => takes(world, ref, vehicle)));
}

/**
 * A bay for a new machine: at random among those with the narrowest filter that lets it in, so that bays meant
 * for tractors fill up before ones meant for anything, even if less than that fits in one. Bays that are finished go
 * before ones being built, and one that makes a pair of a combine and a header before others like it.
 */
export function pickBay(world: World, vehicle: Vehicle, random = chance(world, "bays")): BayRef | null {
    const rank = ({ parking, bay }: BayRef) => (parking.construction === null ? 0 : 1000) + (parking.filters[bay] === null ? 500 : 0) + breadth(parking, bay) - (partnerIn({ parking, bay }) ? 0.5 : 0);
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

const COMBINE_PARKING = "It needs a combine parking or a combine barn: build one first";
/** Whether a machine is only kept where combines have their headers behind them. */
const needsCombineParking = (vehicle: Vehicle): boolean => vehicle instanceof Header || (vehicle instanceof Harvester && vehicle.detachable);

/** Why there is no place to order a machine for, whatever it costs, or null. */
export function spaceProblem(world: World, Model: Model, bay: BayRef | null = null): string | null {
    const vehicle = new Model();
    if (bay) {
        const { parking } = bay;
        if (!parkings(world).includes(parking)) return "That space is gone";
        if (!fitsIn(parking, vehicle, bay.bay)) {
            if (parking.partnerOf(bay.bay) !== null) return `That place is for a ${parking.filterable(bay.bay) ? "combine" : "header"}`;
            return needsCombineParking(vehicle) ? COMBINE_PARKING : "It is too big for that space";
        }
        const pair = pairProblem(bay, vehicle);
        if (pair) return pair;
        if (!accepts(parking.filters[bay.bay]!, vehicle.model)) return "That space is set to other machines";
        if (!bayFree(world, bay)) return "That space is taken";
    } else if (!openBays(world, vehicle).length) {
        const all = parkings(world).flatMap((parking) => parking.filters.map((filter, bay) => ({ parking, filter, bay })));
        const big = all.filter(({ parking, bay }) => fitsIn(parking, vehicle, bay));
        if (!big.length && needsCombineParking(vehicle)) return COMBINE_PARKING;
        if (!all.length) return "Build a parking space or a vehicle barn first";
        if (!big.length) return "No space is big enough: build a large one";
        if (vehicle instanceof Header && big.every((ref) => pairProblem(ref, vehicle) || !bayFree(world, ref)) && big.some((ref) => pairProblem(ref, vehicle) && bayFree(world, ref))) return "It is too wide for your combines with a free place behind them";
        return big.some(({ filter }) => accepts(filter, vehicle.model)) ? "Every space for it is taken" : "No space is set to take it";
    }
    return null;
}

/** Why a machine can't be ordered now, for a bay or for whichever takes it, or null. */
export function orderProblem(world: World, Model: Model, bay: BayRef | null = null): string | null {
    const problem = spaceProblem(world, Model, bay);
    if (problem) return problem;
    const { cost } = buyingPrice(world, vehiclePrice(new Model()));
    return world.resource(Intake).sandbox || canAfford(world, cost) ? null : `You can't afford it: it costs ${formatMoney(cost)}`;
}

/** Buy a machine: it is paid now, a bay is kept for it (see `pickBay`), and it is delivered there later. `loan` is the one that pays for it. */
export function orderVehicle(world: World, Model: Model, bay: BayRef | null = null, loan?: number): BayRef | null {
    const vehicle = new Model();
    if (orderProblem(world, Model, bay)) return null;
    const { cost, months } = world.resource(Intake).sandbox ? { cost: 0, months: 0 } : buyingPrice(world, vehiclePrice(vehicle));
    const ref = bay ?? pickBay(world, vehicle);
    if (!ref || !spend(world, cost)) return null;
    const order: VehicleOrder = { Model, cost, arrives: world.resource(Clock).elapsed + months * MONTH, loan };
    ref.parking.orders[ref.bay] = order;
    world.resource(Structures).orderedFor = ref;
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

/** Have vehicles stand on the floors of structures and drive over the water on the bridges. */
export function layFloors(world: World): void {
    world.resource(Floors).push((x, z) => floorAt(world, x, z), (x, z) => deckAt(world.resource(Roads).graph, x, z));
}

export const StructuresPlugin: Plugin = {
    name: "Structures",
    dependencies: [ClockPlugin, TerrainPlugin, FieldsPlugin, RoadsPlugin, VehiclesPlugin],
    initialize(world) {
        layFloors(world);
    },
    systems: [
        { name: "Structures/Deliver", update: deliverVehicles },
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
                    for (const structure of state.list) structure.settle(world);
                    for (const vehicle of world.resource(Vehicles).list)
                        if (!vehicle.task && vehicle.home) parkVehicle(world, vehicle);
                }
                if (state.terrainVersion === terrain.version) return;
                state.terrainVersion = terrain.version;
                // New ground: stand everything on it again, and bring parked vehicles back to their bays.
                for (const structure of state.list) structure.settle(world);
                for (const vehicle of world.resource(Vehicles).list) if (!vehicle.task && vehicle.home) parkVehicle(world, vehicle);
            },
        },
    ],
};
