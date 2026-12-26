import type { Plugin, World } from "@dylanebert/shallot";
import { monthText, today } from "../economy/clock";
import { berthOf, fetchImplement, isIdle, nearest, type Rig, returnImplement, shelve, unhitch } from "../hitching";
import { homeParking, parkVehicle, StructuresPlugin } from "../structures";
import { CROP, CUT, Ground, PAGE, Terrain } from "../terrain";
import { advanceVehicles, Harvester, Header, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Crop, type Field, Fields, FieldsPlugin, shareLeft } from ".";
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
    crop: Crop;
    /** Field.sown when the harvest began */
    sown: number;
}

/** One harvester per field being harvested. What is cut is marked in the ground's cover grid (CUT). */
export const Harvest = {
    create: () => ({
        harvesters: new Map<number, HarvestJob>(),
        /** combines bringing back a header from a harvest that was called off */
        recalled: [] as Rig<Header, Harvester>[],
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

/** A parked combine, and the header it is to fetch if it has none of its own. */
interface Candidate {
    vehicle: Harvester;
    header: Header | null;
}

/** The parked combine nearest a point that has a header or can fetch one, with the widest header it takes: the nearest of those. */
function findCombine(world: World, near: Point2): Candidate | null {
    const idle = world.resource(Vehicles).list.filter(isIdle);
    const headers = idle.filter((v): v is Header => v instanceof Header);
    const takes = (combine: Harvester) => headers.filter((header) => combine.canTow(header));
    const combine = nearest(idle.filter((v): v is Harvester => v instanceof Harvester && (!v.detachable || takes(v).length > 0)), near);
    if (!combine) return null;
    const widest = Math.max(...takes(combine).map((header) => header.cuttingWidth));
    return { vehicle: combine, header: nearest(takes(combine).filter((header) => header.cuttingWidth === widest), combine.position) };
}

/** What is missing to harvest, or null. */
function machineProblem(world: World, near: Point2): string | null {
    if (findCombine(world, near)) return null;
    const { list } = world.resource(Vehicles);
    const bare = list.filter((v): v is Harvester => v instanceof Harvester && v.detachable && isIdle(v));
    if (!bare.length) return "Buy a combine in the shop";
    if (list.some((v) => v instanceof Header && bare.some((combine) => combine.canTow(v)))) return "The combine's header is in use";
    return list.some((v) => v instanceof Header) ? "The header is too wide for the combine: buy a narrower one" : "Buy a header for the combine in the shop";
}

/** Why a field can't be harvested now, or null. */
export function harvestProblem(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field?.crop) return "Nothing is planted";
    if (world.resource(Harvest).harvesters.has(id)) return "Already harvesting";
    if (beingSown(world, id)) return "Still being sown";
    const now = today(world);
    if (field.growth!.ripe > now) return `Ripe in ${monthText(field.growth!.ripe, now)}`;
    return machineProblem(world, center(field.points));
}

/**
 * Send the nearest parked combine to harvest a planted field. It drives out of its bay, along the roads (when
 * they are quicker) to the point of the field nearest its bay, works lanes over the whole field cutting what
 * it drives over, and drives back and reverses into its bay. If its headers come off it goes by way of the bay one
 * is kept in, both ways. Returns false when no combine is free.
 */
export function startHarvest(world: World, id: number): boolean {
    const harvest = world.resource(Harvest);
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || harvestProblem(world, id)) return false;
    const { vehicle, header } = findCombine(world, center(field.points))!;
    const { crop, growth } = { crop: field.crop!, growth: field.growth! };
    // From now on it loses nothing more.
    growth.kept = shareLeft(growth, today(world));
    const job: HarvestJob = { vehicle, header, stage: "fetching", workFrom: 0, workTo: 0, total: 0, worked: 0, done: false, crop, sown: field.sown };
    harvest.harvesters.set(id, job);
    if (header) fetchImplement(world, { tractor: vehicle, implement: header }, `Harvesting ${field.name}`);
    else {
        const home = berthOf(world, vehicle)!;
        setOut(world, job, field, home, leaving(vehicle, home));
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

/** Move the harvests along: headers go on and off, and those whose combine is back in its bay are done. */
function finish(world: World): void {
    const harvest = world.resource(Harvest);
    const fields = world.resource(Fields);
    for (const rig of harvest.recalled)
        if (rig.tractor.settled) {
            unhitch(world, rig);
            // It parks by itself from here.
            rig.tractor.engaged = false;
        }
    harvest.recalled = harvest.recalled.filter(({ tractor }) => tractor.implement !== null);
    for (const [id, job] of harvest.harvesters) {
        const { vehicle, header } = job;
        if (job.done || !vehicle.settled) continue;
        fields.version++;
        if (header && job.stage === "fetching") {
            const field = fields.list.find((f) => f.id === id);
            if (!field) continue;
            vehicle.couple(header);
            const shelf = berthOf(world, header, vehicle)!;
            setOut(world, job, field, shelf, leaving(vehicle, shelf));
            continue;
        }
        if (header && job.stage === "working") {
            job.stage = "parking";
            unhitch(world, { tractor: vehicle, implement: header });
            continue;
        }
        job.done = true;
        job.worked = job.total;
        parkVehicle(world, vehicle);
    }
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
    harvest.harvesters.delete(id);
    const vehicle = job.vehicle;
    vehicle.onMove = null;
    if (job.done) return;
    const { header } = job;
    if (header && home) return shelve(world, { tractor: vehicle, implement: header });
    if (header && job.stage === "working") {
        const rig = { tractor: vehicle, implement: header };
        vehicle.holding = vehicle.unloading = false;
        returnImplement(world, rig, { from: vehicle.position, exit: [] });
        harvest.recalled.push(rig);
        return;
    }
    // It is not on yet, or off again.
    if (header && job.stage === "fetching") parkVehicle(world, header);
    vehicle.engaged = false;
    const parking = homeParking(world, vehicle);
    if (home || !parking || !vehicle.home) {
        parkVehicle(world, vehicle);
        return;
    }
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
                    for (const rig of harvest.recalled) shelve(world, rig);
                    harvest.recalled = [];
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
