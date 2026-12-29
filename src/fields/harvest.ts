import type { Plugin, World } from "@dylanebert/shallot";
import { notAllowed, takenOn } from "../contracts/state";
import { monthText, today } from "../economy/clock";
import { berthOf, canTurnBack, isIdle, nearest } from "../hitching";
import { headerOf, parkVehicle, StructuresPlugin } from "../structures";
import { CROP, CUT, Ground, PAGE, STRAW, Terrain } from "../terrain";
import { advanceVehicles, Harvester, Header, TakingUp, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { weatherLoss } from "../weather/loss";
import { tooWetToCut, wetProblem } from "../weather/state";
import { driverStays, freeDrivers } from "../workers";
import { CROP_TYPES, type Field, fieldById, Fields, FieldsPlugin, type Grain, harvested, isGrain, shareLeft, strawOf } from ".";
import { crewStatus, type FieldWork, FieldWorks, findSplit, joinField, type Machine, setOutOn, type Share, type ShareState, shareState, TOO_LITTLE, unfinished, wholeField } from "./crew";
import { type Departure, leaving, markSwath, resized, STRAW_WIDTH, wayHome } from "./field-work";
import { center } from "./geometry";
import { beginTrip, callOff, endTrip, fromWagon, HeaderTrips, otherStands, stepTrip, tripOf } from "./header-trip";
import { irrigating } from "./irrigation";
import { waitOutRain } from "./rain";
import { beingSown } from "./sowing";
import { treating } from "./treatment";
import { wagonSpot } from "./wagon-stand";
import { weedLoss } from "./weeds";

/**
 * A combine harvesting a field, or its share of one: out of its bay, over the field, and back. One whose header comes
 * off tows that there and back on a wagon (see ./header-trip).
 */
interface HarvestJob extends Share {
    vehicle: Harvester;
    /** the header it brings, or null for one that is always on */
    header: Header | null;
    done: boolean;
    /** whether the last lane is behind it */
    cleared: boolean;
    crop: Grain;
    /** the contract it is for, or 0: whose grain it is follows from it */
    contract: number;
    /** Field.sown when the harvest began */
    sown: number;
    /** grain that a m² of the field gives, worked out as it sets out */
    liters: number;
}

/** The combines on every field being harvested. What is cut is marked in the ground's cover grid (CUT). */
export const Harvest = {
    create: () => ({
        /** those that are done stay until the field is sown again or gone */
        jobs: [] as HarvestJob[],
        /** combines on their way home from a field that was sown again or is gone, by way of their header's wagon */
        homebound: [] as Harvester[],
        fieldsVersion: -1,
        terrainVersion: -1,
    }),
};

/** The jobs of a field's harvest, the first combine's first. */
export const harvestJobs = (world: World, id: number): HarvestJob[] => world.resource(Harvest).jobs.filter((job) => job.field === id);

export type HarvestStatus =
    | { state: "none" }
    | { state: "fetching" | "travelling" | "harvesting" | "waiting" | "returning" | "done"; progress: number };

/** What a combine is doing. One that stands still on the field waits for its tank to be emptied, or for dry weather. */
function combineState(world: World, job: HarvestJob): ShareState {
    if (job.stage === "working" && job.vehicle.heldUp) return "waiting";
    // It is "fetching" its header at the field.
    if (job.stage === "fetching" && tripOf(world, job.vehicle)?.phase === "towing") return "travelling";
    return shareState(job);
}

/** Whether a field is being or has been harvested, what its combines are doing, and how far along the work is. */
export function harvestStatus(world: World, id: number): HarvestStatus {
    const jobs = harvestJobs(world, id);
    if (!jobs.length) return { state: "none" };
    const crew = crewStatus(jobs.filter((job) => !job.done), (job) => combineState(world, job));
    if (!crew) return { state: "done", progress: 1 };
    return { state: crew.state === "working" ? "harvesting" : crew.state, progress: crew.progress };
}

/** Whether a combine has all it cuts with: its own header, or one behind it in its bay. */
const equipped = (world: World, combine: Harvester): boolean => !combine.detachable || headerOf(world, combine) !== null;

/**
 * Combines that can take on a field: parked ones, when there is somebody to drive them, and ones on their way home
 * that can still turn back. One whose header comes off needs one in its bay, and has to have the wagon hitched on.
 */
export function freeCombines(world: World): Harvester[] {
    const { jobs, homebound } = world.resource(Harvest);
    const passing = [...homebound, ...jobs.filter((job) => !job.done && combineState(world, job) === "returning").map((job) => job.vehicle)];
    const idle = freeDrivers(world) > 0 ? world.resource(Vehicles).list.filter((v): v is Harvester => v instanceof Harvester && isIdle(v)) : [];
    return [
        ...idle,
        ...passing.filter((v) => (!v.detachable || tripOf(world, v)?.phase === "home") && canTurnBack(v) && driverStays(world, v)),
    ].filter((v) => berthOf(world, v) !== null && equipped(world, v));
}

/** The kind of machine there is none of to harvest with, or null. */
export function missingToHarvest(world: World): "combine" | "header" | null {
    const combines = world.resource(Vehicles).list.filter((v): v is Harvester => v instanceof Harvester);
    if (!combines.length) return "combine";
    return combines.some((combine) => equipped(world, combine)) ? null : "header";
}

/** What is missing to harvest, or null. */
function machineProblem(world: World): string | null {
    const { list } = world.resource(Vehicles);
    const missing = missingToHarvest(world);
    if (missing === "combine") return "Buy a combine in the shop";
    if (missing) return "Buy a header for the combine's bay in the shop";
    if (freeCombines(world).length) return null;
    return list.some((v) => v instanceof Harvester && isIdle(v) && equipped(world, v)) ? "No worker is free" : "All combines are busy";
}

/** Why a field can't be harvested now, or null. */
export function harvestProblem(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const barred = field ? notAllowed(world, field, "harvest") : null;
    if (barred) return barred;
    if (!field?.crop) return "Nothing is planted";
    const { grain } = CROP_TYPES[field.crop];
    if (!isGrain(field.crop)) return `A combine doesn't cut ${grain}`;
    if (harvestJobs(world, id).length) return "Already harvesting";
    if (beingSown(world, id)) return "Still being sown";
    const care = treating(world, id) ?? irrigating(world, id);
    if (care) return care;
    const now = today(world);
    if (field.growth!.ripe > now) return `Ripe in ${monthText(field.growth!.ripe, now)}`;
    // What there is to buy comes first: rain passes by itself.
    return (missingToHarvest(world) === null ? wetProblem(world) : null) ?? machineProblem(world);
}

/** Seconds a combine takes to leave its wagon at a field and fit the header. */
const FITTING = 50;

/** The combine to send to a field: the nearest that is free, with its header. */
function pickCombine(world: World, field: Field): (Machine & { vehicle: Harvester; header: Header | null }) | null {
    const vehicle = nearest(freeCombines(world), center(field.points));
    if (!vehicle) return null;
    const header = headerOf(world, vehicle);
    const berth = berthOf(world, vehicle)!;
    return {
        vehicle,
        header,
        cutter: { workWidth: header?.cuttingWidth ?? vehicle.harvestWidth, reach: vehicle.reachWith(header) },
        berth,
        fetching: false,
        from: isIdle(vehicle) ? leaving(vehicle, berth, header ? vehicle.towedWith(header.wagon) : 0).from : vehicle.position,
        settingUp: header ? FITTING : 0,
    };
}

/**
 * Send the nearest free combine to harvest a planted field. It drives out of its bay, or straight on from the
 * field it has just done, along the roads (when they are quicker) to the point of the field nearest to it, works
 * lanes over the whole field cutting what it drives over, and drives back and reverses into its bay. If its
 * header comes off it leaves the wagon beside the field for as long. Returns false when no combine is free.
 */
export function startHarvest(world: World, id: number): boolean {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || harvestProblem(world, id)) return false;
    const machine = pickCombine(world, field)!;
    // From now on it loses nothing more.
    field.growth!.kept = shareLeft(field.growth!, today(world));
    send(world, field, machine, wholeField(world, field, machine));
    return true;
}

/** Give a combine its share of a field and send it off. */
function send(world: World, field: Field, { vehicle, header, from }: NonNullable<ReturnType<typeof pickCombine>>, share: Share): void {
    const harvest = world.resource(Harvest);
    const passing = !isIdle(vehicle);
    harvest.homebound = harvest.homebound.filter((v) => v !== vehicle);
    for (const job of harvest.jobs) if (job.vehicle === vehicle && !job.done) complete(world, job);
    const job: HarvestJob = { ...share, vehicle, header, done: false, cleared: false, crop: field.crop as Grain, contract: takenOn(world, field.id)?.id ?? 0, sown: field.sown, liters: 0 };
    harvest.jobs.push(job);
    if (header) {
        const stand = wagonSpot(world, field, vehicle, header, job.lanes, from, otherStands(world, vehicle));
        beginTrip(world, stand, field);
        job.berth = stand;
    } else setOut(world, job, field, passing ? { from: vehicle.position, exit: [] } : leaving(vehicle, berthOf(world, vehicle)!));
    world.resource(Fields).version++;
}

/** The combines that still have some of a field to cut. */
const cutting = (world: World, id: number) => harvestJobs(world, id).filter((job) => !job.done && unfinished(job));

/** How sharing a harvest between combines works. */
export const HarvestWork: FieldWork = {
    machine: "combine",
    crew: cutting,
    helpProblem(world, id) {
        const field = world.resource(Fields).list.find((f) => f.id === id);
        const crew = cutting(world, id);
        if (!field || !crew.length) return "Nothing is being harvested";
        const problem = wetProblem(world) ?? machineProblem(world);
        if (problem) return problem;
        return findSplit(crew, pickCombine(world, field)!) ? null : TOO_LITTLE;
    },
    sendHelp(world, id, saving) {
        const field = world.resource(Fields).list.find((f) => f.id === id);
        const machine = field && !tooWetToCut(world) && pickCombine(world, field);
        const share = machine && joinField(world, field, cutting(world, id), machine, saving);
        if (!share) return false;
        send(world, field, machine, share);
        return true;
    },
    // One that is parked is sent only when that leaves somebody to haul the grain.
    spare: (world) => !tooWetToCut(world) && freeCombines(world).some((combine) => !isIdle(combine) || freeDrivers(world) > 1),
};

/** Drive to the field, over the job's share of it, and back to its berth: the combine's bay, or its header's wagon. */
function setOut(world: World, job: HarvestJob, field: Field, departure: Departure): void {
    const { vehicle } = job;
    const growth = field.growth!;
    setOutOn(world, field, job, "Cut", departure);
    job.liters = growth.yield * (growth.kept ?? 1) * (1 - weedLoss(growth, today(world))) * (1 - weatherLoss(growth));
    vehicle.task = `Harvesting ${field.name}`;
    attach(world, job);
}

/** Have a combine cut the crop as it drives. */
function attach(world: World, job: HarvestJob): void {
    const { vehicle, crop, contract, cutter, liters } = job;
    vehicle.onMove = (from, to, heading) => {
        // Only field work cuts; the trips there and back don't.
        if (vehicle.target < job.workFrom || vehicle.target >= job.workTo) return;
        job.worked += Math.hypot(to[0] - from[0], to[1] - from[1]);
        const cut = markSwath(world, job.field, from, to, heading, cutter, (value) => ((value & (CROP | CUT)) === CROP ? value | CUT : value));
        if (cut > 0) Object.assign(vehicle, { crop, contract });
        vehicle.grain = Math.min(vehicle.grainTankCapacity, vehicle.grain + cut * liters);
        if (strawOf(crop) === 0) return;
        const field = fieldById(world, job.field);
        if (!field) return;
        const straw = (field.straw ??= { kg: 0, cells: 0, rows: [] });
        straw.kg += cut * liters * strawOf(crop);
        if (!vehicle.path[vehicle.target]!.working) return;
        // The straw falls out behind it, in a row down the middle of what it cut.
        const [bx, bz] = [Math.sin(heading) * (vehicle.length / 2), Math.cos(heading) * (vehicle.length / 2)];
        const fallen = (value: number) => ((value & (CROP | CUT)) === (CROP | CUT) ? value | STRAW : value);
        straw.cells += markSwath(world, field.id, [from[0] - bx, from[1] - bz], [to[0] - bx, to[1] - bz], heading, { workWidth: STRAW_WIDTH, reach: 1 }, fallen);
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

/** A combine is past its last lane. The field is harvested once they all are. */
function clear(world: World, job: HarvestJob): void {
    if (job.cleared) return;
    job.cleared = true;
    // On its way home, or to its header's wagon, it cuts nothing more.
    job.vehicle.onMove = null;
    const field = fieldById(world, job.field);
    if (field?.sown === job.sown) field.straw?.rows.push(...job.lanes.map((lane) => resized(lane, -job.cutter.reach / 2)));
    if (field?.sown === job.sown && harvestJobs(world, job.field).every((other) => other.cleared)) harvested(world, field);
}

/** A harvest its combine has nothing more to do with. */
function complete(world: World, job: HarvestJob): void {
    clear(world, job);
    job.done = true;
    job.worked = job.total;
}

/** Stop the combines that are in their lanes while it is too wet to cut. */
export const mindTheRain = (world: World): void => waitOutRain(world, world.resource(Harvest).jobs.filter((job) => !job.done));

/** Move the harvests along: note the fields that are cut, have headers put on and off, and park the combines that are back. */
function finish(world: World): void {
    const harvest = world.resource(Harvest);
    const fields = world.resource(Fields);
    mindTheRain(world);
    for (const job of harvest.jobs) {
        if (job.done) continue;
        const { vehicle } = job;
        if (job.stage === "working" && vehicle.target >= job.workTo) clear(world, job);
        const trip = tripOf(world, vehicle);
        if (!trip) {
            if (!vehicle.settled) continue;
            complete(world, job);
            parkVehicle(world, vehicle);
            fields.version++;
            continue;
        }
        const { phase } = trip;
        const field = fieldById(world, job.field);
        // The field is gone: it is called off in a moment.
        if (phase === "fitting" && !field) continue;
        const came = stepTrip(world, trip);
        if (came === "ready") setOut(world, job, field!, fromWagon(trip, job.lanes[0]!.start));
        else if (came === "parked") complete(world, job);
        else if (trip.phase === "laying") job.stage = "parking";
        if (trip.phase !== phase || came) fields.version++;
    }
    harvest.homebound = harvest.homebound.filter((vehicle) => {
        const trip = tripOf(world, vehicle);
        if (trip) return stepTrip(world, trip) !== "parked";
        if (!vehicle.settled) return true;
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
 * Forget a combine's job. If it is still out it drives back to its bay (or, with `home`, is put straight back in its
 * bay). Sowing the field again, or deleting it, clears its cut cells.
 */
function remove(world: World, job: HarvestJob, home = false): void {
    const harvest = world.resource(Harvest);
    const returning = combineState(world, job) === "returning";
    harvest.jobs = harvest.jobs.filter((other) => other !== job);
    // Its combine may be at work on another field by now.
    if (job.done) return;
    const { vehicle } = job;
    vehicle.onMove = null;
    const trip = tripOf(world, vehicle);
    const berth = berthOf(world, vehicle);
    if (home || !berth) {
        if (trip) endTrip(world, trip);
        else parkVehicle(world, vehicle);
        return;
    }
    harvest.homebound.push(vehicle);
    if (returning) return;
    vehicle.unloading = false;
    if (trip) return callOff(world, trip);
    vehicle.drive(wayHome(world, vehicle, vehicle.position, berth));
    vehicle.task = "Returning to its space";
}

/** Drop harvests whose field was deleted or sown again. */
function validate(world: World): void {
    const fields = world.resource(Fields);
    for (const job of world.resource(Harvest).jobs) {
        const field = fieldById(world, job.field);
        if (!field?.crop || field.sown !== job.sown) remove(world, job);
    }
}

export const HarvestPlugin: Plugin = {
    name: "Harvest",
    dependencies: [FieldsPlugin, VehiclesPlugin, StructuresPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(finish);
        world.resource(TakingUp).push((w) => {
            for (const job of w.resource(Harvest).jobs) if (job.stage === "working" && !job.cleared) attach(w, job);
        });
        world.resource(FieldWorks).push(HarvestWork);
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
                    for (const job of harvest.jobs) remove(world, job, true);
                    for (const trip of world.resource(HeaderTrips).list) endTrip(world, trip);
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
