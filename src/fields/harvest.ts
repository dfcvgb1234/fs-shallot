import type { Plugin, World } from "@dylanebert/shallot";
import { monthText, today } from "../economy/clock";
import { berthOf, canTurnBack, fetchImplement, isIdle, nearest, returnImplement, shelve, unhitch } from "../hitching";
import { homeParking, parkVehicle, StructuresPlugin } from "../structures";
import { CROP, CUT, Ground, PAGE, Terrain } from "../terrain";
import { advanceVehicles, Harvester, Header, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Crop, type Field, Fields, FieldsPlugin, harvested, shareLeft } from ".";
import { type Berth, type Cutter, type Departure, leaving, markSwath, planFieldTrip, wayHome } from "./field-work";
import { center, type Point2 } from "./geometry";
import { beingSown } from "./sowing";

/**
 * A combine harvesting one field: out of its bay, over the field, and back. One whose headers come off fetches one
 * from its bay first, and takes it back there before it parks.
 */
interface HarvestJob {
    vehicle: Harvester;
    /** the header it fetches, or null for one with its own */
    header: Header | null;
    /** "working" is the trip to the field, over it and back with the header */
    stage: "fetching" | "working" | "parking";
    /** path index of the first waypoint on the field, and the one after the last lane */
    workFrom: number;
    workTo: number;
    /** meters of field work, and how much of it is done */
    total: number;
    worked: number;
    done: boolean;
    /** whether the last lane is behind it */
    cleared: boolean;
    crop: Crop;
    /** Field.sown when the harvest began */
    sown: number;
}

/** One harvester per field being harvested. What is cut is marked in the ground's cover grid (CUT). */
export const Harvest = {
    create: () => ({
        harvesters: new Map<number, HarvestJob>(),
        /** combines on their way home from a field that was sown again or is gone, by way of their header's bay */
        homebound: [] as Harvester[],
        fieldsVersion: -1,
        terrainVersion: -1,
    }),
};

export type HarvestStatus =
    | { state: "none" }
    | { state: "fetching" | "travelling" | "harvesting" | "waiting" | "returning" | "done"; progress: number };

/** Whether a field is being or has been harvested, what its combine is doing, and how far along the work is. */
export function harvestStatus(world: World, id: number): HarvestStatus {
    const job = world.resource(Harvest).harvesters.get(id);
    if (!job) return { state: "none" };
    if (job.stage === "fetching") return { state: "fetching", progress: 0 };
    if (job.stage === "parking" && !job.done) return { state: "returning", progress: 1 };
    const progress = job.total > 0 ? Math.min(1, job.worked / job.total) : 1;
    const target = job.vehicle.target;
    const state = job.done
        ? "done"
        : job.vehicle.holding
          ? "waiting"
          : target < job.workFrom
          ? "travelling"
          : target < job.workTo
            ? "harvesting"
            : "returning";
    return { state, progress };
}

/** The parked headers a combine can fetch. */
function headersFor(world: World, combine: Harvester): Header[] {
    return world.resource(Vehicles).list.filter((v): v is Header => v instanceof Header && isIdle(v) && combine.canTow(v));
}

/**
 * Combines that can take on a field: parked ones, and ones on their way home that can still turn back. One whose
 * headers come off needs one: there has to be one to fetch, or it still has it on.
 */
export function freeCombines(world: World): Harvester[] {
    const { harvesters, homebound } = world.resource(Harvest);
    const passing = [...homebound];
    for (const [id, job] of harvesters) if (harvestStatus(world, id).state === "returning") passing.push(job.vehicle);
    const idle = world.resource(Vehicles).list.filter((v): v is Harvester => v instanceof Harvester && isIdle(v));
    return [
        ...idle.filter((v) => !v.detachable || headersFor(world, v).length > 0),
        ...passing.filter((v) => (!v.detachable || v.header !== null) && canTurnBack(v)),
    ].filter((v) => berthOf(world, v) !== null);
}

/** The kind of machine there is none of to harvest with, or null. */
export function missingToHarvest(world: World): "combine" | "header" | null {
    const { list } = world.resource(Vehicles);
    const combines = list.filter((v): v is Harvester => v instanceof Harvester);
    if (!combines.length) return "combine";
    return combines.some((combine) => !combine.detachable || list.some((v) => v instanceof Header && combine.canTow(v))) ? null : "header";
}

/** What is missing to harvest, or null. */
function machineProblem(world: World): string | null {
    const { list } = world.resource(Vehicles);
    const missing = missingToHarvest(world);
    if (missing === "combine") return "Buy a combine in the shop";
    if (missing) return list.some((v) => v instanceof Header) ? "The header is too wide for the combine: buy a narrower one" : "Buy a header for the combine in the shop";
    if (freeCombines(world).length) return null;
    return list.some((v) => v instanceof Harvester && isIdle(v)) ? "The combine's header is in use" : "All combines are busy";
}

/** Why a field can't be harvested now, or null. */
export function harvestProblem(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (field?.owner) return "It isn't your field";
    if (!field?.crop) return "Nothing is planted";
    if (world.resource(Harvest).harvesters.has(id)) return "Already harvesting";
    if (beingSown(world, id)) return "Still being sown";
    const now = today(world);
    if (field.growth!.ripe > now) return `Ripe in ${monthText(field.growth!.ripe, now)}`;
    return machineProblem(world);
}

/**
 * Send the nearest free combine to harvest a planted field. It drives out of its bay, or straight on from the
 * field it has just done, along the roads (when they are quicker) to the point of the field nearest to it, works
 * lanes over the whole field cutting what it drives over, and drives back and reverses into its bay. If its
 * headers come off it goes by way of the bay the widest it takes is kept in, both ways. Returns false when no
 * combine is free.
 */
export function startHarvest(world: World, id: number): boolean {
    const harvest = world.resource(Harvest);
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || harvestProblem(world, id)) return false;
    const vehicle = nearest(freeCombines(world), center(field.points))!;
    const passing = !isIdle(vehicle);
    harvest.homebound = harvest.homebound.filter((v) => v !== vehicle);
    for (const job of harvest.harvesters.values()) if (job.vehicle === vehicle && !job.done) complete(job);
    let header = vehicle.header;
    if (!passing && vehicle.detachable) {
        const headers = headersFor(world, vehicle);
        const widest = Math.max(...headers.map((h) => h.cuttingWidth));
        header = nearest(headers.filter((h) => h.cuttingWidth === widest), vehicle.position);
    }
    // From now on it loses nothing more.
    field.growth!.kept = shareLeft(field.growth!, today(world));
    const job: HarvestJob = {
        vehicle,
        header,
        stage: "fetching",
        workFrom: 0,
        workTo: 0,
        total: 0,
        worked: 0,
        done: false,
        cleared: false,
        crop: field.crop!,
        sown: field.sown,
    };
    harvest.harvesters.set(id, job);
    if (header && !passing) fetchImplement(world, { tractor: vehicle, implement: header }, `Harvesting ${field.name}`);
    else {
        const berth = header ? berthOf(world, header, vehicle)! : berthOf(world, vehicle)!;
        if (header) header.task = `Harvesting ${field.name}`;
        setOut(world, job, field, berth, passing ? { from: vehicle.position, exit: [] } : leaving(vehicle, berth));
    }
    world.resource(Fields).version++;
    return true;
}

/** Drive to the field, over the whole of it, and back to `berth`: the combine's own bay, or its header's. */
function setOut(world: World, job: HarvestJob, field: Field, berth: Berth, departure: Departure): void {
    const { vehicle, crop } = job;
    const growth = field.growth!;
    const cutter: Cutter = { workWidth: vehicle.cutWidth, reach: vehicle.reach };
    const { path, workFrom, workTo, total } = planFieldTrip(world, field, vehicle, cutter, berth, "Cut", departure);
    Object.assign(job, { stage: "working", workFrom, workTo, total });
    const liters = growth.yield * (growth.kept ?? 1);
    vehicle.drive(path);
    vehicle.task = `Harvesting ${field.name}`;
    vehicle.onMove = (from, to, heading) => {
        // Only field work cuts; the trips there and back don't.
        if (vehicle.target < job.workFrom || vehicle.target >= job.workTo) return;
        job.worked += Math.hypot(to[0] - from[0], to[1] - from[1]);
        const cut = markSwath(world, field.id, from, to, heading, cutter, (value) => ((value & (CROP | CUT)) === CROP ? value | CUT : value));
        if (cut > 0) vehicle.crop = crop;
        vehicle.grain = Math.min(vehicle.grainTankCapacity, vehicle.grain + cut * liters);
    };
}

/** Whether a crop stands uncut at a ground point. */
export function cropStands(world: World, x: number, z: number): boolean {
    const cover = world.resource(Ground).cover;
    const i = cover.cell(x);
    const j = cover.cell(z);
    if (i < 0 || j < 0 || i >= cover.size || j >= cover.size) return false;
    const value = cover.pageAt(i >> 6, j >> 6)?.data[(j & (PAGE - 1)) * PAGE + (i & (PAGE - 1))] ?? 0;
    return (value & (CROP | CUT)) === CROP;
}

/** A harvest its combine has nothing more to do with. */
function complete(job: HarvestJob): void {
    job.done = true;
    job.worked = job.total;
}

/** Move the harvests along: note the fields that are cut, put headers on and off, and park the combines that are back. */
function finish(world: World): void {
    const harvest = world.resource(Harvest);
    const fields = world.resource(Fields);
    for (const [id, job] of harvest.harvesters) {
        if (job.done) continue;
        const { vehicle, header } = job;
        const field = fields.list.find((f) => f.id === id);
        if (!job.cleared && job.stage === "working" && vehicle.target >= job.workTo) {
            job.cleared = true;
            if (field?.sown === job.sown) harvested(world, field);
        }
        if (!vehicle.settled) continue;
        if (header && job.stage === "fetching") {
            if (!field) continue;
            vehicle.couple(header);
            const shelf = berthOf(world, header, vehicle)!;
            setOut(world, job, field, shelf, leaving(vehicle, shelf));
        } else if (header && job.stage === "working") {
            job.stage = "parking";
            unhitch(world, { tractor: vehicle, implement: header });
        } else {
            complete(job);
            parkVehicle(world, vehicle);
        }
        fields.version++;
    }
    harvest.homebound = harvest.homebound.filter((vehicle) => {
        if (!vehicle.settled) return true;
        if (vehicle.header) {
            unhitch(world, { tractor: vehicle, implement: vehicle.header });
            return true;
        }
        parkVehicle(world, vehicle);
        return false;
    });
}

/** Run every vehicle forward by `seconds` without rendering, in short steps (tests, fast-forward). */
export function advanceHarvest(world: World, seconds: number, step = 0.05): void {
    for (let t = 0; t < seconds; t += step) advanceVehicles(world, Math.min(step, seconds - t));
    finish(world);
}

/**
 * Forget a harvest. A combine still out drives back to its bay (or, with `home`, is put straight back in its
 * bay). Sowing the field again, or deleting it, clears its cut cells.
 */
function remove(world: World, id: number, home = false): void {
    const harvest = world.resource(Harvest);
    const job = harvest.harvesters.get(id);
    if (!job) return;
    const returning = harvestStatus(world, id).state === "returning";
    harvest.harvesters.delete(id);
    // Its combine may be at work on another field by now.
    if (job.done) return;
    const { vehicle, header } = job;
    vehicle.onMove = null;
    if (header && home) return shelve(world, { tractor: vehicle, implement: header });
    // It never got that far.
    if (header && job.stage === "fetching") parkVehicle(world, header);
    const parking = homeParking(world, vehicle);
    if (home || !parking || !vehicle.home) {
        parkVehicle(world, vehicle);
        return;
    }
    harvest.homebound.push(vehicle);
    if (returning) return;
    vehicle.unloading = false;
    if (vehicle.header) return returnImplement(world, { tractor: vehicle, implement: vehicle.header }, { from: vehicle.position, exit: [] });
    vehicle.drive(wayHome(world, vehicle, vehicle.position, { parking, bay: vehicle.home.bay }));
    vehicle.task = "Returning to its space";
}

/** Drop harvests whose field was deleted or sown again. */
function validate(world: World): void {
    const fields = world.resource(Fields);
    for (const [id, job] of world.resource(Harvest).harvesters) {
        const field = fields.list.find((f) => f.id === id);
        if (!field?.crop || field.sown !== job.sown) remove(world, id);
    }
}

export const HarvestPlugin: Plugin = {
    name: "Harvest",
    dependencies: [FieldsPlugin, VehiclesPlugin, StructuresPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(finish);
    },
    systems: [
        {
            name: "Harvest/Update",
            update(world) {
                const harvest = world.resource(Harvest);
                const fields = world.resource(Fields);
                const terrain = world.resource(Terrain);
                if (harvest.terrainVersion !== terrain.version) {
                    // A new heightmap is a new farm: every field stands again.
                    harvest.terrainVersion = terrain.version;
                    for (const id of [...harvest.harvesters.keys()]) remove(world, id, true);
                    for (const vehicle of harvest.homebound) {
                        if (vehicle.header) shelve(world, { tractor: vehicle, implement: vehicle.header });
                        else parkVehicle(world, vehicle);
                    }
                    harvest.homebound = [];
                }
                if (harvest.fieldsVersion !== fields.version) {
                    harvest.fieldsVersion = fields.version;
                    validate(world);
                }
                // VehiclesPlugin drives the harvesters; their onMove cuts the crop.
                finish(world);
            },
        },
    ],
};
