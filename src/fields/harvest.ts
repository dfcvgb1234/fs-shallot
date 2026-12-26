import type { Plugin, World } from "@dylanebert/shallot";
import { monthText, today } from "../economy/clock";
import { berthOf, canTurnBack, isIdle, nearest } from "../hitching";
import { homeParking, parkVehicle, StructuresPlugin } from "../structures";
import { CROP, CUT, Ground, PAGE, Terrain } from "../terrain";
import { advanceVehicles, Harvester, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Crop, Fields, FieldsPlugin, harvested, shareLeft } from ".";
import { type Cutter, markSwath, planFieldTrip, wayHome } from "./field-work";
import { center } from "./geometry";
import { beingSown } from "./sowing";

/** A combine harvesting one field: out of its bay, over the field, and back. */
interface HarvestJob {
    vehicle: Harvester;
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
        /** combines on their way home from a field that was sown again or is gone */
        homebound: [] as Harvester[],
        fieldsVersion: -1,
        terrainVersion: -1,
    }),
};

export type HarvestStatus =
    | { state: "none" }
    | { state: "travelling" | "harvesting" | "waiting" | "returning" | "done"; progress: number };

/** Whether a field is being or has been harvested, what its combine is doing, and how far along the work is. */
export function harvestStatus(world: World, id: number): HarvestStatus {
    const job = world.resource(Harvest).harvesters.get(id);
    if (!job) return { state: "none" };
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

/** Combines that can take on a field: parked ones, and ones on their way home that can still turn back. */
export function freeCombines(world: World): Harvester[] {
    const { harvesters, homebound } = world.resource(Harvest);
    const passing = [...homebound];
    for (const [id, job] of harvesters) if (harvestStatus(world, id).state === "returning") passing.push(job.vehicle);
    const idle = world.resource(Vehicles).list.filter((v): v is Harvester => v instanceof Harvester && isIdle(v));
    return [...idle, ...passing.filter(canTurnBack)].filter((v) => berthOf(world, v) !== null);
}

/** Why a field can't be harvested now, or null. */
export function harvestProblem(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field?.crop) return "Nothing is planted";
    if (world.resource(Harvest).harvesters.has(id)) return "Already harvesting";
    if (beingSown(world, id)) return "Still being sown";
    const now = today(world);
    if (field.growth!.ripe > now) return `Ripe in ${monthText(field.growth!.ripe, now)}`;
    if (!world.resource(Vehicles).list.some((v) => v instanceof Harvester)) return "Buy a combine in the shop";
    return freeCombines(world).length ? null : "All combines are busy";
}

/**
 * Send the nearest free combine to harvest a planted field. It drives out of its bay, or straight on from the
 * field it has just done, along the roads (when they are quicker) to the point of the field nearest to it, works
 * lanes over the whole field cutting what it drives over, and drives back and reverses into its bay. Returns
 * false when no combine is free.
 */
export function startHarvest(world: World, id: number): boolean {
    const harvest = world.resource(Harvest);
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || harvestProblem(world, id)) return false;
    const vehicle = nearest(freeCombines(world), center(field.points))!;
    const berth = berthOf(world, vehicle)!;
    const passing = !isIdle(vehicle);
    if (passing) {
        harvest.homebound = harvest.homebound.filter((v) => v !== vehicle);
        for (const job of harvest.harvesters.values()) if (job.vehicle === vehicle) complete(job);
    }
    const cutter: Cutter = { workWidth: vehicle.harvestWidth, reach: vehicle.reach };
    const { path, workFrom, workTo, total } = planFieldTrip(world, field, vehicle, cutter, berth, "Cut", passing ? { from: vehicle.position, exit: [] } : undefined);
    vehicle.drive(path);
    vehicle.task = `Harvesting ${field.name}`;
    const { crop, growth } = { crop: field.crop!, growth: field.growth! };
    // From now on it loses nothing more.
    growth.kept = shareLeft(growth, today(world));
    const liters = growth.yield * growth.kept;
    const job: HarvestJob = {
        vehicle,
        workFrom,
        workTo,
        total,
        worked: 0,
        done: false,
        cleared: false,
        crop,
        sown: field.sown,
    };
    vehicle.onMove = (from, to, heading) => {
        // Only field work cuts; the trips there and back don't.
        if (vehicle.target < job.workFrom || vehicle.target >= job.workTo) return;
        job.worked += Math.hypot(to[0] - from[0], to[1] - from[1]);
        const cut = markSwath(world, id, from, to, heading, cutter, (value) => ((value & (CROP | CUT)) === CROP ? value | CUT : value));
        if (cut > 0) vehicle.crop = crop;
        vehicle.grain = Math.min(vehicle.grainTankCapacity, vehicle.grain + cut * liters);
    };
    harvest.harvesters.set(id, job);
    world.resource(Fields).version++;
    return true;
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

/** Note the fields that are cut, mark harvests whose combine is back in its bay as done, and park it. */
function finish(world: World): void {
    const harvest = world.resource(Harvest);
    const fields = world.resource(Fields);
    for (const [id, job] of harvest.harvesters) {
        if (job.done) continue;
        if (!job.cleared && job.vehicle.target >= job.workTo) {
            job.cleared = true;
            const field = fields.list.find((f) => f.id === id);
            if (field?.sown === job.sown) harvested(world, field);
        }
        if (job.vehicle.moving) continue;
        complete(job);
        parkVehicle(world, job.vehicle);
        fields.version++;
    }
    harvest.homebound = harvest.homebound.filter((vehicle) => {
        if (vehicle.moving) return true;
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
    const vehicle = job.vehicle;
    vehicle.onMove = null;
    const parking = homeParking(world, vehicle);
    if (home || !parking || !vehicle.home) {
        parkVehicle(world, vehicle);
        return;
    }
    harvest.homebound.push(vehicle);
    if (returning) return;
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
                    for (const vehicle of harvest.homebound) parkVehicle(world, vehicle);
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
