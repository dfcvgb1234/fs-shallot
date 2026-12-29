import type { Plugin, World } from "@dylanebert/shallot";
import type { Grain } from "../fields/crop-types";
import { leaving, wayHome } from "../fields/field-work";
import type { Point2 } from "../fields/geometry";
import { berthOf, canTurnBack, isIdle, nearest } from "../hitching";
import { type Compartment, type FlatStorage, type LoadingPlace, parkVehicle, stillStands, StructuresPlugin } from "../structures";
import { Terrain } from "../terrain";
import { armsStill, CURLED, isLoader, type Loader, Puller, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin, type Waypoint } from "../vehicles";
import { driverStays, freeDrivers, giveBackDriver, hasLentDriver, lendDriver, staff } from "../workers";
import { DockUsers, dockTaken, setOff, travel, type DockUser } from "./trips";

/**
 * Getting grain out of a flat grain storage: a loader takes it from the floor of a compartment, a bucket at a time, to
 * the vehicles that stand at the building's loading places, until none of them wants more.
 *
 * One that is kept in the building's own parking space is worked by the driver of the first vehicle that waits for
 * it, which stands without one meanwhile (see ../workers). One from elsewhere comes with a driver of its own.
 */

/** Something to be loaded from a compartment, from when a hauler is given it until it has it all. */
export interface Load {
    vehicle: Vehicle;
    from: Compartment;
    /** where it stands to be loaded, and the middle of its bed; null until it does */
    place: LoadingPlace | null;
    at: Point2;
    /** liters it still wants */
    left: number;
    put(liters: number, crop: Grain): void;
}

/** What is to be loaded: lists of loads, asked for anew at every step. */
export const Loads = { create: () => [] as ((world: World) => readonly Load[])[] };

/** "ready" is in its bay with nobody in it, and "queueing" outside a compartment that something else is at. */
type Stage = "ready" | "coming" | "waiting" | "lining" | "queueing" | "entering" | "scooping" | "reaching" | "emptying" | "clearing" | "returning";

/** One loader's work at one building. */
interface LoadingJob extends DockUser {
    loader: Loader;
    storage: FlatStorage;
    stage: Stage;
    /** the compartment it takes grain from, which its bucket is filled with */
    dock: Compartment | null;
    /** what it is loading */
    target: Vehicle | null;
}

export const Loading = { create: () => ({ jobs: [] as LoadingJob[], terrainVersion: -1 }) };

/** Liters that aren't worth a trip. */
const REST = 1;
/** m/s in front of the building. */
const PACE = 4;
/** How much of the bucket's way it has turned before grain runs out of it, and liters a second then, as a share of what it holds. */
const RUNS_AT = 0.2;
const POUR = 0.7;
/** How high the arms are carried on the way out, 0 to 1. */
const CARRIED = 0.12;
/** Meters it backs off from what it loaded before it turns. */
const BACK_OFF = 4;

const loads = (world: World, storage: FlatStorage): Load[] => world.resource(Loads).flatMap((list) => list(world).filter(({ from }) => from.building === storage));
const jobAt = (world: World, storage: FlatStorage): LoadingJob | undefined => world.resource(Loading).jobs.find((job) => job.storage === storage);
const loadersOf = (world: World): Loader[] => world.resource(Vehicles).list.filter(isLoader);
const keptIn = (storage: FlatStorage, loader: Vehicle): boolean => loader.home?.parking === storage.id;

/** What keeps the grain in a building from being loaded, were a vehicle to set out for it now, for the player, or null. `without` is a loader that is to do something else. */
export function loaderProblem(world: World, storage: FlatStorage, without: Vehicle | null = null): string | null {
    const loaders = loadersOf(world).filter((loader) => loader !== without);
    if (!loaders.length) return "Buy a wheel loader, or a row-crop tractor with a front loader, to load grain from the flat grain storage";
    const job = jobAt(world, storage);
    if ((job && job.loader !== without) || loaders.some((loader) => isIdle(loader) && keptIn(storage, loader))) return null;
    if (!loaders.some(isIdle)) return "Waiting for the loader, which is at work elsewhere";
    // One for the loader, and one for what it loads.
    if (freeDrivers(world) >= 2) return null;
    return staff(world) >= 2 ? "Waiting for a second free worker, to work the loader" : "The loader is kept elsewhere, so it needs a worker of its own: hire one, or keep it in the flat grain storage's parking space";
}

/** Tractors that can't be sent out to haul from these buildings, as they are the ones that have to load there. */
export function neededLoaders(world: World, storages: readonly FlatStorage[]): Vehicle[] {
    if (!storages.length) return [];
    return loadersOf(world).filter((loader) => loader instanceof Puller && isIdle(loader) && storages.some((storage) => !loaderProblem(world, storage) && loaderProblem(world, storage, loader)));
}

/** Whether nobody will ever come to load what waits at a building, as things are. */
export function noLoaderComes(world: World, storage: FlatStorage): boolean {
    if (jobAt(world, storage)) return false;
    // One that waits there itself won't.
    const waiting = new Set<Vehicle>(loads(world, storage).map(({ vehicle }) => vehicle));
    const loaders = loadersOf(world).filter((loader) => !waiting.has(loader));
    return !loaders.some((loader) => keptIn(storage, loader) || staff(world) >= 2);
}

/** Whether a vehicle that has its load can leave: the loader is clear of it, and somebody is there to drive it. */
export function mayLeave(world: World, vehicle: Vehicle): boolean {
    if (world.resource(Loading).jobs.some(({ target, stage }) => target === vehicle && (stage === "emptying" || stage === "clearing"))) return false;
    if (!hasLentDriver(world, vehicle)) return true;
    if (freeDrivers(world) <= 0) {
        vehicle.task = "Waiting for its driver, who is loading";
        return false;
    }
    // Whoever is free takes it from here, and the loader keeps the driver it has.
    giveBackDriver(world, vehicle, false);
    return true;
}

/** Where a vehicle is to go for a load: the loading place that fewer are at or heading for. */
export function placeFor(world: World, storage: FlatStorage): LoadingPlace {
    const users = world.resource(DockUsers).flatMap((list) => list());
    const busy = (place: LoadingPlace) => users.filter(({ dock }) => dock === place).length;
    const [left, right] = storage.loadingPlaces as [LoadingPlace, LoadingPlace];
    return busy(left) < busy(right) ? left : right;
}

/** Whether a loader is moving grain about in a building. */
export const isLoading = (world: World, storage: FlatStorage): boolean => {
    const job = jobAt(world, storage);
    return !!job && (job.docked || job.target !== null || job.loader.bucket.load > 0);
};

/** What the loader of a building is doing, or why there is none, for the player. */
export function loaderText(world: World, storage: FlatStorage): string {
    const job = jobAt(world, storage);
    if (!job) return loaderProblem(world, storage) ?? "Ready to load";
    const { loader, stage, target } = job;
    if (stage === "ready") return `${loader.model} waits for what is on its way`;
    return target ? `${loader.model} is loading a ${target.model.toLowerCase()}` : `${loader.model}: ${(loader.task ?? "").toLowerCase()}`;
}

/** What a loader is to load next: what it was at if that wants more, else whatever has stood there longest. */
function pick(world: World, { storage, target }: LoadingJob): Load | null {
    const ready = loads(world, storage).filter(({ place, left, from }) => place && left > REST && from.grain + from.lifted > REST);
    return ready.find(({ vehicle }) => vehicle === target) ?? ready[0] ?? null;
}
/** What a loader is loading, for as long as that wants more. */
const current = (world: World, { storage, target, dock }: LoadingJob): Load | null =>
    loads(world, storage).find(({ vehicle, place, from, left }) => vehicle === target && place && from === dock && left > 0) ?? null;

/** Places in the building's frame: x along it, z out of its front. */
type Spot = readonly [x: number, z: number, reverse?: boolean];
const across = (compartment: Compartment) => compartment.building.toLocal(...compartment.position)[0];
/** z where a loader is clear of the building's front. */
const gate = ({ depth }: FlatStorage, { length }: Loader) => depth / 2 + length / 2 + 2;

function drive({ storage, loader }: LoadingJob, spots: readonly Spot[], why: string): void {
    loader.drive(spots.map(([x, z, reverse = false]): Waypoint => {
        const [wx, wz] = storage.toWorld(x, z);
        return { x: wx, z: wz, reverse, maxSpeed: PACE, why };
    }));
}

/** In front of the building's parking space, where one from elsewhere waits. */
const waitingAt = (storage: FlatStorage, loader: Loader): Point2 => storage.apron(0, loader.length);

/** Have a loader line up with a compartment, its bucket ahead. It turns by backing; `side` is the end of the building it has just loaded something at, or 0. */
function lineUp(world: World, job: LoadingJob, load: { from: Compartment; vehicle: Vehicle | null }, side = 0): void {
    const { storage, loader } = job;
    const x = across(load.from);
    const out = gate(storage, loader);
    const [lx, lz] = storage.toLocal(...loader.position);
    let spots: Spot[];
    if (side) {
        // Tail out into the yard, then ahead.
        const turn = side * (lx - x) >= 4 ? x : lx - side * 4;
        spots = [[turn + side * 1.5, lz + 0.6, true], [turn, lz + 2.5, true], [turn, Math.max(lz + 7, out + 4), true], [x, out]];
    } else {
        // Along the front past it, back into the yard, then ahead.
        const past: Spot[] = lz < out - 1 ? [[lx, out]] : [];
        spots = [...past, [Math.max(x + 3, lx - 3), out + 4], [x - 4, out + 5.5], [x - 1.5, out + 6.1, true], [x, out + 8, true], [x, out + 10.5, true], [x, out]];
    }
    Object.assign(job, { stage: "lining", dock: load.from, docked: false, target: load.vehicle });
    loader.bucket.raise = 0;
    loader.bucket.tip = loader.bucket.load > 0 ? CURLED : 0;
    loader.task = "Loading grain";
    drive(job, spots, "Line up with the compartment");
}

/** Send a loader out of the compartment to the side of what it loads, its bucket over the bed. */
function reach({ storage, loader, dock }: LoadingJob, { place, at }: Load): Spot[] {
    const { side } = place!;
    const x = across(dock!);
    const out = gate(storage, loader);
    const z = Math.max(storage.depth / 2 + 2.3, storage.toLocal(...at)[1]);
    // The grain falls a little short of the bed's middle: the loader stays clear of its side.
    const stop = Math.abs(storage.toLocal(...place!.position)[0]) - 0.7 - loader.emptiesAt;
    const tail = side * Math.min(side * x - 4.5, stop - 9);
    return [[x, out, true], [x + (tail - x) * 0.35, out + 1.8, true], [tail, out + 2.4, true], [side * (stop - 3.5), z], [side * stop, z]];
}

/** Put what is in the bucket back where it came from. */
function putBack({ loader, dock }: LoadingJob): void {
    if (loader.bucket.load > 0) dock?.putBack(loader.bucket.load);
    loader.bucket.load = 0;
}

function goHome(world: World, job: LoadingJob): void {
    const { storage, loader } = job;
    putBack(job);
    loader.bucket.reset();
    Object.assign(job, { stage: "returning", dock: null, docked: false, target: null });
    loader.task = "Returning to its space";
    const home = berthOf(world, loader);
    if (!home) return loader.drive([]);
    if (home.parking === storage) return loader.drive(storage.enterBay(home.bay, loader.length));
    setOff(world, loader, wayHome(world, loader, loader.position, home));
}

/** Send a loader to the building it is to work at, from its bay or on its way back there. */
function come(world: World, job: LoadingJob): void {
    const { storage, loader } = job;
    const berth = berthOf(world, loader);
    const exit = job.stage === "ready" && berth ? leaving(loader, berth).exit : [];
    job.stage = "coming";
    job.target = null;
    loader.task = "Going to load grain";
    setOff(world, loader, travel(world, loader, exit, waitingAt(storage, loader), "Reach the front of the flat grain storage"));
}

/** What a loader does once it has nothing on: the next vehicle that waits, else home. One that was sent from elsewhere stays for those on their way. */
function next(world: World, job: LoadingJob, side = 0): void {
    const { storage, loader } = job;
    const lent = keptIn(storage, loader);
    const load = lent || driverStays(world, loader) ? pick(world, job) : null;
    if (load) return lineUp(world, job, load, side);
    job.target = null;
    if (!lent && driverStays(world, loader) && loads(world, storage).length) return job.stage === "waiting" ? undefined : come(world, job);
    goHome(world, job);
}

/** Move one job along. */
function advance(world: World, job: LoadingJob, seconds: number): void {
    const { storage, loader, dock } = job;
    const { bucket } = loader;
    if (!stillStands(world, storage) && job.stage !== "returning") {
        // It was pulled down, with the grain in it.
        bucket.reset();
        return goHome(world, job);
    }
    if (job.docked && (job.stage === "reaching" || job.stage === "clearing") && storage.toLocal(...loader.position)[1] >= gate(storage, loader) - 0.5) {
        job.docked = false;
        if (bucket.load > 0) bucket.raise = 1;
    }
    switch (job.stage) {
        case "ready": {
            const load = pick(world, job);
            if (!load) return;
            lendDriver(world, load.vehicle, loader);
            return lineUp(world, job, load);
        }
        case "coming":
            if (loader.moving) return;
            job.stage = "waiting";
            loader.task = "Waiting for something to load";
            return next(world, job);
        case "waiting":
            return next(world, job);
        case "lining":
        case "queueing": {
            if (loader.moving) return;
            job.stage = "queueing";
            if (!current(world, job) && bucket.load <= 0) return next(world, job);
            if (dockTaken(world, job)) return;
            job.docked = true;
            job.stage = "entering";
            // Into the foot of the heap.
            const into = Math.max(-storage.depth / 2 + 0.6, dock!.face - 1) + loader.digsAt;
            return drive(job, [[across(dock!), into]], "Drive into the grain");
        }
        case "entering":
            if (loader.moving) return;
            putBack(job);
            bucket.raise = 0;
            bucket.tip = CURLED;
            job.stage = "scooping";
            return;
        case "scooping": {
            if (!armsStill(loader)) return;
            const load = current(world, job);
            const out = gate(storage, loader);
            if (load) {
                bucket.crop = dock!.crop;
                bucket.load = dock!.lift(Math.min(bucket.capacity, load.left));
            }
            if (!load || bucket.load <= 0) {
                job.stage = "clearing";
                return drive(job, [[across(dock!), out, true]], "Back out of the compartment");
            }
            bucket.raise = CARRIED;
            job.stage = "reaching";
            return drive(job, reach(job, load), "Bring the bucket to what is loaded");
        }
        case "reaching":
            if (loader.moving || !armsStill(loader)) return;
            // Nobody wants it any more: back where it came from.
            if (!current(world, job)) return lineUp(world, job, { from: dock!, vehicle: null }, Math.sign(storage.toLocal(...loader.position)[0]));
            bucket.tip = 1;
            job.stage = "emptying";
            return;
        case "emptying": {
            const load = current(world, job);
            if (load && loader.tipped >= RUNS_AT) {
                const liters = Math.min(bucket.capacity * POUR * seconds, bucket.load, load.left);
                load.put(liters, bucket.crop);
                bucket.load -= liters;
                dock!.lifted = Math.max(0, dock!.lifted - liters);
            }
            if (load && bucket.load > 1e-6) return;
            if (bucket.load <= 1e-6) bucket.load = dock!.lifted = 0;
            bucket.tip = bucket.load > 0 ? CURLED : 0;
            job.stage = "clearing";
            const [x, z] = storage.toLocal(...loader.position);
            return drive(job, [[x - Math.sign(x) * BACK_OFF, z, true]], "Back away from what was loaded");
        }
        case "clearing": {
            if (loader.moving) return;
            const [x] = storage.toLocal(...loader.position);
            // Out of the compartment it faces that, and beside a vehicle one end of the building.
            const side = Math.abs(x - across(dock!)) < 0.1 ? 0 : Math.sign(x);
            if (bucket.load > 0) return lineUp(world, job, { from: dock!, vehicle: null }, side);
            return next(world, job, side);
        }
        case "returning": {
            if (loader.moving) {
                if (!canTurnBack(loader) || !stillStands(world, storage) || !loads(world, storage).length) return;
                // Something else came meanwhile.
                if (keptIn(storage, loader)) {
                    const load = pick(world, job);
                    if (load) lineUp(world, job, load);
                } else if (driverStays(world, loader)) come(world, job);
                return;
            }
            parkVehicle(world, loader);
            loader.task = null;
            loader.engaged = false;
        }
    }
}

/** The loader to send for: the one kept in the building, else the nearest that is free, if there is somebody to drive it. */
function findLoader(world: World, storage: FlatStorage): Loader | null {
    const idle = loadersOf(world).filter(isIdle);
    return idle.find((loader) => keptIn(storage, loader)) ?? (freeDrivers(world) > 0 ? nearest(idle, storage.position) : null);
}

/** Run the loaders for a stretch of time. */
export function loadingStep(world: World, seconds: number): void {
    const state = world.resource(Loading);
    const { version } = world.resource(Terrain);
    if (state.terrainVersion !== version) {
        // A new map: all are back where they are kept, with nothing in the bucket.
        state.terrainVersion = version;
        for (const job of state.jobs) {
            putBack(job);
            job.loader.bucket.reset();
            job.loader.armUp = job.loader.tipped = 0;
            giveBackDriver(world, job.loader);
            parkVehicle(world, job.loader);
        }
        state.jobs = [];
    }
    const wanted = new Set(world.resource(Loads).flatMap((list) => list(world).map(({ from }) => from.building)));
    for (const storage of wanted) {
        if (jobAt(world, storage) || !stillStands(world, storage)) continue;
        const loader = findLoader(world, storage);
        if (!loader) continue;
        const job: LoadingJob = { loader, storage, stage: "ready", dock: null, docked: false, target: null };
        loader.engaged = true;
        state.jobs.push(job);
        if (!keptIn(storage, loader)) come(world, job);
    }
    if (!state.jobs.length) return;
    const there = new Set(world.resource(Vehicles).list);
    state.jobs = state.jobs.filter((job) => {
        const { loader, storage } = job;
        // It was sold where it stood, with the building or without.
        if (!there.has(loader)) return false;
        if (job.stage === "ready" && (!wanted.has(storage) || !stillStands(world, storage))) {
            loader.engaged = false;
            return false;
        }
        advance(world, job, seconds);
        if (loader.engaged) return true;
        giveBackDriver(world, loader);
        return false;
    });
}

export const LoadingPlugin: Plugin = {
    name: "Loading",
    dependencies: [StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(loadingStep);
        world.resource(DockUsers).push(() => world.resource(Loading).jobs);
    },
};
