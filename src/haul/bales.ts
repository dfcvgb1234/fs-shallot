import type { Plugin, World } from "@dylanebert/shallot";
import { BALE_GOODS, BALE_KINDS, BALE_SIZES, type Bale, type BaleGood, type BaleKind, Bales, balesOn, takeBale } from "../bales";
import { type BaleRow, baleRows } from "../bales/rows";
import { deliverTo, MarketPlugin, markets } from "../economy/market";
import { Fields, FieldsPlugin } from "../fields";
import { baleStatus, BalingPlugin } from "../fields/baling";
import { center, type Point2 } from "../fields/geometry";
import { berthOf, canTurnBack, distance, fetchImplement, findRig, isIdle, nearest, type Rig, returnImplement, shelve, unhitch } from "../hitching";
import { avoidBuildings, type Dock, DREGS, finished, HayShelter, type Market, parkVehicle, type Structure, Structures, StructuresPlugin } from "../structures";
import { Terrain } from "../terrain";
import { BaleTrailer, SelfLoadingBaleTrailer, Tractor, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin, type Waypoint } from "../vehicles";
import { driverStays, freeDrivers } from "../workers";
import { goodsClaimed, saleable } from "./goods-jobs";
import { backUpTo, DockUsers, reachDock, setOff, travel } from "./trips";

/**
 * Bales on the road: a self-loading trailer picks them up off the fields and takes them to a hay shelter, and a plain
 * one takes them from there to a market that was asked to buy straw or hay. Both go by themselves, as grain does.
 */

/** m/s past the bales while picking them up: the small ones lie closer together. */
export const PICK_SPEED: Record<BaleKind, number> = { small: 2.5, medium: 4.5, large: 4.5 };
/** kg a second that go on or off a trailer at a shelter or a market. */
const HANDLING = 110;
/** Meters straight ahead from a shelter or a market before turning off. */
const LEAVE = 9;
/** Meters straight on along a row before turning off for the road. */
const PULL_OUT = 12;

/** "hitching" is fetching the trailer, "stowing" its arm folding in, and "parking" the tractor's own way home at the end. */
type Stage = "hitching" | "travelling" | "collecting" | "stowing" | "delivering" | "unloading" | "lowering" | "fetching" | "loading" | "returning" | "parking";

/** Past one row on a field: its waypoints before and along it. */
interface Pass {
    row: BaleRow;
    /** path index of the waypoint at its end */
    end: number;
}

interface BaleJob {
    vehicle: Tractor;
    trailer: BaleTrailer;
    stage: Stage;
    /** the field it collects from, or is sent to */
    field: number | null;
    passes: Pass[];
    /** the shelter or market it is at, or on its way to */
    dock: Dock | null;
    docked: boolean;
    /** the market its load is for, and the bales it goes to a shelter for */
    market: Market | null;
    kind: BaleKind;
    good: BaleGood;
    amount: number;
    /** kg handled towards the next bale */
    handled: number;
    /** whether it stands in the trailer's bay still */
    inBay: boolean;
}

export const BaleHaul = { create: () => ({ jobs: [] as BaleJob[], terrainVersion: -1 }) };

const shelters = (world: World): readonly HayShelter[] => finished(world, isHayShelter);
const isHayShelter = (s: Structure): s is HayShelter => s instanceof HayShelter;
const isLoader = (v: Vehicle): v is SelfLoadingBaleTrailer => v instanceof SelfLoadingBaleTrailer;
const isFlatbed = (v: Vehicle): v is BaleTrailer => v instanceof BaleTrailer && !v.selfLoading;

/** What bales are, of which only like ones go together. */
type Lot = Pick<Bale, "kind" | "good">;
const alike = (a: Lot, b: Lot) => a.kind === b.kind && a.good === b.good;

/** The nearest shelter with room for a kind of bale, one nobody is heading for if there is one. */
function pickShelter(world: World, from: Point2, { kind, good }: Lot): HayShelter | null {
    const open = shelters(world).filter((s) => s.roomFor(kind, good) > 0);
    const taken = new Set(world.resource(BaleHaul).jobs.map((job) => job.dock));
    return nearest(open.filter((s) => !taken.has(s)), from) ?? nearest(open, from);
}

/** Whether a trailer can take on a kind of bale. */
const takes = (trailer: BaleTrailer, { kind, good }: Lot) => trailer.roomFor(kind, good) > 0;

/** The fields with bales nobody is collecting, that the baler is done with. */
function openFields(world: World): { id: number; position: Point2; lot: Lot }[] {
    const { jobs } = world.resource(BaleHaul);
    return world
        .resource(Fields)
        .list.filter(({ id }) => balesOn(world, id).length > 0 && !jobs.some((job) => job.field === id) && ["none", "returning"].includes(baleStatus(world, id).state))
        .map(({ id, points }) => ({ id, position: center(points), lot: balesOn(world, id)[0]! }));
}

/** Which machine is missing to move bales at all, or null. */
function machineProblem(world: World, match: (v: Vehicle) => v is BaleTrailer, name: string): string | null {
    const { list } = world.resource(Vehicles);
    const trailers = list.filter(match);
    if (!trailers.length) return `Buy a ${name} in the shop`;
    return list.some((v) => v instanceof Tractor && trailers.some((t) => v.canTow(t))) ? null : `Buy a tractor to pull the ${name}`;
}

/** What is missing to bring bales in from the fields, or null. */
export function missingToCollect(world: World): string | null {
    return machineProblem(world, isLoader, "self-loading bale trailer") ?? (shelters(world).length ? null : "Build a hay shelter to keep the bales in");
}

/** What keeps bales of a size and good from being brought in, for the player, or null. */
export function collectProblem(world: World, kind: BaleKind, good: BaleGood = "straw"): string | null {
    const missing = missingToCollect(world);
    if (missing) return missing;
    return shelters(world).some((s) => s.roomFor(kind, good) > 0) ? null : `The hay shelter is full: sell ${good} at a market, or build another`;
}

export type CollectStatus = { state: "none" } | { state: "waiting" | "travelling" | "collecting"; left: number };

/** Whether bales lie on a field, and what is being done about it. */
export function collectStatus(world: World, id: number): CollectStatus {
    const left = balesOn(world, id).length;
    if (!left) return { state: "none" };
    const job = world.resource(BaleHaul).jobs.find((j) => j.field === id);
    return { state: !job ? "waiting" : job.stage === "collecting" ? "collecting" : "travelling", left };
}

/** Whether bales are being brought in from the fields, or could be. */
export const collecting = (world: World): boolean =>
    world.resource(BaleHaul).jobs.some((job) => job.field !== null) || openFields(world).some(({ lot }) => !collectProblem(world, lot.kind, lot.good));

/** The way out of where a tractor and trailer stand. */
function wayOut(world: World, job: BaleJob): Waypoint[] {
    const { vehicle, trailer } = job;
    if (job.inBay) {
        job.inBay = false;
        const { parking, bay } = berthOf(world, trailer)!;
        return parking.leaveBay(bay, vehicle.length, vehicle.towed);
    }
    if (job.stage === "returning") return [];
    const { docked, dock } = job;
    const [x, z] = vehicle.toWorld(0, docked ? LEAVE : PULL_OUT);
    return [{ x, z, maxSpeed: 4, why: docked && dock ? `Pull away from ${dock.spot}` : "Pull out with the bales" }];
}

/** Send a tractor and trailer past all the bales that lie on a field, row by row. */
function collect(world: World, job: BaleJob, field: number, lot: Lot): void {
    const { kind, good } = lot;
    const { vehicle } = job;
    const trailer = job.trailer as SelfLoadingBaleTrailer;
    const all = baleRows(balesOn(world, field).filter((b) => alike(b, lot)), { reach: trailer.reach, ahead: vehicle.reachTo(trailer) });
    // From whichever end of them all is nearer.
    const rows = all.length > 1 && distance(all.at(-1)!.start, vehicle.position) < distance(all[0]!.start, vehicle.position) ? all.reverse() : all;
    const exit = job.stage === "collecting" || job.stage === "stowing" ? [] : wayOut(world, job);
    const { list } = world.resource(Structures);
    const path = avoidBuildings(list, vehicle.position, travel(world, vehicle, exit, rows[0]!.start, "Reach the bales"));
    const from = path.length;
    job.passes = rows.map((row, i) => {
        if (i > 0) {
            const before = rows[i - 1]!.end;
            path.push(...avoidBuildings(list, before, [{ x: row.start[0], z: row.start[1], maxSpeed: 4, why: `Turn to row ${i + 1} of ${rows.length}` }]));
        }
        path.push({ x: row.end[0], z: row.end[1], maxSpeed: PICK_SPEED[kind], why: `Pick up the bales in row ${i + 1} of ${rows.length}` });
        return { row, end: path.length - 1 };
    });
    vehicle.drive(path);
    vehicle.stopAt = from;
    Object.assign(job, { stage: "travelling", field, kind, good, dock: null, docked: false, market: null });
    vehicle.task = trailer.task = "Collecting bales";
}

/** Take up the bales as the arm comes to them, standing still while it is not back from the one before. Returns whether it is done here. */
function pickUp(world: World, job: BaleJob): boolean {
    const { vehicle, passes, field } = job;
    const trailer = job.trailer as SelfLoadingBaleTrailer;
    const lying = new Set<Bale>(balesOn(world, field!));
    if (!lying.size || !takes(trailer, job) || !vehicle.moving) return true;
    const pass = passes.find(({ end }) => end >= vehicle.target);
    vehicle.holding = !trailer.ready;
    if (!pass || vehicle.target !== pass.end) return false;
    const { bales, heading } = pass.row;
    const next = bales.find((bale) => lying.has(bale));
    if (!next) return false;
    const [dx, dz] = [next.at[0] - trailer.position[0], next.at[1] - trailer.position[1]];
    const ahead = dx * Math.sin(heading) + dz * Math.cos(heading) - trailer.reach[1];
    // It goes on while the arm swings up, unless the next bale is there already.
    vehicle.holding = !trailer.ready && ahead < 0.6;
    if (ahead > 0.05 || !trailer.ready) return false;
    takeBale(world, field!, next);
    trailer.pickUp(next.kind, next.good);
    return false;
}

/** Send a load to the market it is for, or to a shelter. Returns false when there is nowhere to take it. */
function deliver(world: World, job: BaleJob): boolean {
    const { vehicle, trailer } = job;
    const market = job.market && markets(world).includes(job.market) ? job.market : null;
    const dock = market ?? pickShelter(world, vehicle.position, trailer);
    if (!dock) return false;
    backUpTo(world, vehicle, wayOut(world, job), dock);
    Object.assign(job, { stage: "delivering", market, dock, docked: false, field: null, handled: 0 });
    vehicle.task = trailer.task = `Taking bales to ${dock.name}`;
    return true;
}

/** A load of bales to sell: the market it is for, and the shelter it is in. */
interface Sale {
    market: Market;
    shelter: HayShelter;
    kind: BaleKind;
    good: BaleGood;
    amount: number;
}

/** kg of a market's order for straw or hay that are on their way to it. */
export function balesOnTheWay(world: World, market: Market, good: BaleGood): number {
    return world
        .resource(BaleHaul)
        .jobs.filter((job) => job.market === market && job.good === good)
        .reduce((sum, { stage, amount, kind, trailer }) => sum + (["hitching", "fetching", "loading"].includes(stage) ? Math.max(amount, trailer.count) * BALE_SIZES[kind].mass : trailer.load), 0);
}

/** Bales of a kind in a shelter that are still to be fetched for a market. */
const balesClaimed = (world: World, shelter: unknown, lot: Lot): number =>
    world.resource(BaleHaul).jobs.reduce((sum, job) => sum + (job.dock === shelter && job.market && alike(job, lot) ? Math.max(0, job.amount - job.trailer.count) : 0), 0);
/** kg of straw or hay in a shelter that are still to be fetched for a market. */
export const baleWeightClaimed = (world: World, shelter: unknown, good: BaleGood): number => BALE_KINDS.reduce((sum, kind) => sum + balesClaimed(world, shelter, { kind, good }) * BALE_SIZES[kind].mass, 0);

/** kg of straw or hay in all shelters that a market's order takes: not what is fetched already, or kept for the animals. */
const forSale = (world: World, good: BaleGood, order: number): number =>
    saleable(world, good, order, shelters(world).reduce((sum, s) => sum + s.stockOf(good) - baleWeightClaimed(world, s, good) - goodsClaimed(world, s, good), 0));

/** A load worth hauling with an empty trailer from where it is, or null: for one market and good, or any. */
function findSale(world: World, trailer: BaleTrailer, from: Point2, only?: { market: Market; good: BaleGood }): Sale | null {
    if (trailer.count > 0 || trailer.freight.amount > 0) return null;
    const { jobs } = world.resource(BaleHaul);
    /** Whether more bales may be brought in before long. */
    const coming = (shelter: HayShelter) => openFields(world).length > 0 || jobs.some((job) => job.field !== null || (job.dock === shelter && !job.market));
    for (const { market, good } of only ? [only] : markets(world).flatMap((m) => BALE_GOODS.map((g) => ({ market: m, good: g })))) {
        const { order } = market.trade[good];
        const need = order ? order.left - balesOnTheWay(world, market, good) : 0;
        if (need <= DREGS) continue;
        const open = forSale(world, good, order!.left);
        const loads = shelters(world).flatMap((shelter) =>
            BALE_KINDS.map((kind) => {
                const { mass } = BALE_SIZES[kind];
                const amount = Math.min(Math.ceil(need / mass), trailer.capacity(kind), shelter.holds(kind, good) - balesClaimed(world, shelter, { kind, good }), Math.floor(open / mass + 1e-6));
                // The end of an order is worth any trip, and so are the last bales; otherwise wait until there is half a load.
                const worth = coming(shelter) ? Math.min(Math.ceil(need / mass), trailer.capacity(kind) / 2) : 1;
                return { market, shelter, kind, good, amount, worth, position: shelter.position };
            }).filter((load) => load.amount >= Math.max(1, load.worth)),
        );
        const load = nearest(loads, from);
        if (load) return load;
    }
    return null;
}

/** Keep a load for a trailer, so that no other comes for it. */
const claim = (job: BaleJob, { market, shelter, kind, good, amount }: Sale) => Object.assign(job, { market, dock: shelter, kind, good, amount });

/** Send a trailer to a shelter for a load to sell. Returns false when nothing is to be sold. */
function fetchSale(world: World, job: BaleJob, sale = findSale(world, job.trailer, job.vehicle.position)): boolean {
    if (!sale) return false;
    backUpTo(world, job.vehicle, wayOut(world, job), sale.shelter);
    claim(job, sale);
    Object.assign(job, { stage: "fetching", docked: false, handled: 0 });
    job.vehicle.task = job.trailer.task = `Fetching bales from ${sale.shelter.name}`;
    return true;
}

/** What keeps a market's order for straw or hay from being filled, for the player, or null. */
export function baleSaleProblem(world: World, market: Market, good: BaleGood): string | null {
    if (!market.trade[good].order || balesOnTheWay(world, market, good) > 0) return null;
    const machines = machineProblem(world, isFlatbed, "bale trailer");
    if (machines) return machines;
    if (!shelters(world).length) return "Build a hay shelter to sell from";
    if (!shelters(world).some((s) => s.stockOf(good) > 0)) return `There are no ${good} bales in the hay shelter`;
    if (forSale(world, good, market.trade[good].order!.left) <= DREGS) return `The ${good} there is, is kept for your animals`;
    if (freeDrivers(world) <= 0) return "Waiting for a free worker";
    if (!findRig(world, market.position, isFlatbed)) return "Waiting for a free tractor and bale trailer";
    return "Waiting for more bales";
}

function goHome(world: World, job: BaleJob): void {
    const { vehicle, trailer } = job;
    const exit = wayOut(world, job);
    const last = exit[exit.length - 1];
    Object.assign(job, { stage: "returning", field: null, dock: null, docked: false, market: null });
    trailer.task = "Returning to its space";
    returnImplement(world, { tractor: vehicle, implement: trailer }, { from: last ? [last.x, last.z] : vehicle.position, exit });
}

/** What a trailer does once it is free: its load to where it goes, else what there is to fetch, else home. */
function next(world: World, job: BaleJob): void {
    const { trailer, vehicle } = job;
    if (trailer.count > 0 && deliver(world, job)) return;
    if (driverStays(world, vehicle) && freeDrivers(world) >= 0) {
        if (trailer.selfLoading) {
            const field = nearest(openFields(world).filter(({ lot }) => takes(trailer, lot) && pickShelter(world, vehicle.position, lot)), vehicle.position);
            if (field) return collect(world, job, field.id, field.lot);
        } else if (fetchSale(world, job)) return;
    }
    goHome(world, job);
}

/** What a tractor does with the trailer it has just hitched: what it was sent out for, if that still wants doing. */
function setOut(world: World, job: BaleJob): void {
    const { field, market, kind, good, amount } = job;
    const shelter = job.dock as HayShelter | null;
    Object.assign(job, { field: null, dock: null, market: null });
    if (field !== null && balesOn(world, field).some((b) => alike(b, job))) return collect(world, job, field, { kind, good });
    if (market?.trade[good].order && shelter && shelters(world).includes(shelter) && shelter.holds(kind, good) >= amount) return void fetchSale(world, job, { market, shelter, kind, good, amount });
    next(world, job);
}

function advanceJob(world: World, job: BaleJob, seconds: number): void {
    const { vehicle, trailer, dock } = job;
    const rig: Rig<BaleTrailer, Tractor> = { tractor: vehicle, implement: trailer };
    const loader = isLoader(trailer) ? trailer : null;
    /** How many bales are handled by now: whole ones only. */
    const handle = (kind: BaleKind) => {
        job.handled += HANDLING * seconds;
        const bales = Math.floor(job.handled / BALE_SIZES[kind].mass);
        job.handled -= bales * BALE_SIZES[kind].mass;
        return bales;
    };
    switch (job.stage) {
        case "hitching":
            if (vehicle.moving) return;
            vehicle.couple(trailer);
            job.inBay = true;
            return setOut(world, job);
        case "travelling":
            // The bales may be cleared away before it gets there.
            if (!balesOn(world, job.field!).length) job.stage = "stowing";
            else if (vehicle.holding || !vehicle.moving) {
                loader!.collecting = true;
                job.stage = "collecting";
            }
            return;
        case "collecting":
            if (pickUp(world, job)) job.stage = "stowing";
            return;
        case "stowing": {
            loader!.collecting = false;
            vehicle.holding = true;
            if (!loader!.ready) return;
            const { field, kind, good } = job;
            job.field = null;
            // Some may be left where it went wrong: past them once more.
            if (takes(trailer, job) && balesOn(world, field!).some((b) => alike(b, job))) return collect(world, job, field!, { kind, good });
            return next(world, job);
        }
        case "fetching":
        case "delivering": {
            // Its shelter or market was pulled down on the way: find something else to do.
            if (!job.docked && !([...shelters(world), ...markets(world)] as Dock[]).includes(dock!)) return next(world, job);
            reachDock(world, job, vehicle);
            if (vehicle.moving) return;
            const unloading = job.stage === "delivering";
            job.stage = unloading ? "unloading" : "loading";
            vehicle.task = trailer.task = `${unloading ? "Unloading" : "Loading"} at ${dock!.name}`;
            return;
        }
        case "loading": {
            // The order may have been stopped since it set out: what is loaded by then is sold.
            const shelter = shelters(world).find((s) => s === dock);
            if (!shelter || !job.market?.trade[job.good].order || trailer.count >= job.amount || shelter.holds(job.kind, job.good) === 0) return next(world, job);
            for (let left = handle(job.kind); left > 0 && trailer.count < job.amount && shelter.take(job.kind, job.good); left--) {
                trailer.kind = job.kind;
                trailer.good = job.good;
                trailer.count++;
            }
            return;
        }
        case "unloading": {
            const { kind, good } = trailer;
            const { mass } = BALE_SIZES[kind];
            const market = markets(world).find((m) => m === dock);
            const shelter = shelters(world).find((s) => s === dock);
            const open = market !== undefined || (shelter?.roomFor(kind, good) ?? 0) > 0;
            if (trailer.count === 0 || !open) {
                job.stage = "lowering";
                return;
            }
            if (loader) {
                loader.raised = true;
                if (loader.tip < loader.tipped) return;
            }
            for (let left = handle(kind); left > 0 && trailer.count > 0; left--) {
                if (market) deliverTo(market, good, mass);
                else if (!shelter!.put(kind, good)) break;
                trailer.count--;
            }
            return;
        }
        case "lowering":
            if (loader) {
                loader.raised = false;
                if (loader.tip > 0) return;
            }
            // What it was to sell is sold.
            job.market = null;
            return next(world, job);
        case "returning":
            if (vehicle.moving) return;
            job.stage = "parking";
            return unhitch(world, rig);
        case "parking":
            if (!vehicle.moving) parkVehicle(world, vehicle);
    }
}

/** Move bales along for a stretch of time. */
export function haulBales(world: World, seconds: number): void {
    const state = world.resource(BaleHaul);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept, with nothing on.
        state.terrainVersion = terrain.version;
        for (const { vehicle, trailer } of state.jobs) shelve(world, { tractor: vehicle, implement: trailer });
        for (const vehicle of world.resource(Vehicles).list) if (vehicle instanceof BaleTrailer) vehicle.count = vehicle.freight.amount = 0;
        state.jobs = [];
    }
    /** Send a parked tractor for a trailer; the job keeps what it is for. */
    const start = ({ tractor, implement }: Rig<BaleTrailer, Tractor>, task: string): BaleJob => {
        const job: BaleJob = { vehicle: tractor, trailer: implement, stage: "hitching", field: null, passes: [], dock: null, docked: false, market: null, kind: implement.kind, good: implement.good, amount: 0, handled: 0, inBay: false };
        state.jobs.push(job);
        fetchImplement(world, { tractor, implement }, task);
        return job;
    };
    /** One on its way home that can take something else on, nearest a point. */
    const passing = (at: Point2, suits: (trailer: BaleTrailer) => boolean) => {
        const jobs = state.jobs.filter((job) => job.stage === "returning" && canTurnBack(job.vehicle) && driverStays(world, job.vehicle) && suits(job.trailer));
        const near = nearest(jobs.map((job) => job.vehicle), at);
        return jobs.find((job) => job.vehicle === near);
    };
    // Bales brought home for want of a shelter go to one as soon as there is one.
    const stuck = (trailer: BaleTrailer) => trailer.count > 0 && pickShelter(world, trailer.position, trailer) !== null;
    const loaded = passing([0, 0], stuck);
    if (loaded) deliver(world, loaded);
    if (world.resource(Vehicles).list.some((v) => v instanceof BaleTrailer && isIdle(v) && stuck(v))) {
        const rig = findRig(world, [0, 0], (v): v is BaleTrailer => v instanceof BaleTrailer && stuck(v));
        if (rig) start(rig, "Hauling bales");
    }
    for (const { id, position, lot } of openFields(world)) {
        if (!pickShelter(world, position, lot)) continue;
        const suits = (trailer: BaleTrailer) => trailer.selfLoading && takes(trailer, lot);
        const back = freeDrivers(world) >= 0 ? passing(position, suits) : undefined;
        if (back) {
            collect(world, back, id, lot);
            continue;
        }
        const rig = findRig(world, position, (v): v is SelfLoadingBaleTrailer => isLoader(v) && suits(v));
        if (rig) Object.assign(start(rig, "Collecting bales"), { field: id, kind: lot.kind, good: lot.good });
    }
    for (const market of markets(world)) {
        for (const good of BALE_GOODS) {
            if (!market.trade[good].order) continue;
            const wanted = { market, good };
            const suits = (trailer: BaleTrailer) => !trailer.selfLoading && findSale(world, trailer, trailer.position, wanted) !== null;
            const back = freeDrivers(world) >= 0 ? passing(market.position, suits) : undefined;
            if (back) {
                fetchSale(world, back, findSale(world, back.trailer, back.vehicle.position, wanted));
                continue;
            }
            const rig = findRig(world, market.position, (v): v is BaleTrailer => isFlatbed(v) && suits(v));
            if (rig) claim(start(rig, "Hauling bales"), findSale(world, rig.implement, rig.implement.position, wanted)!);
        }
    }
    for (const job of state.jobs) advanceJob(world, job, seconds);
    state.jobs = state.jobs.filter((job) => job.vehicle.task !== null);
}

export const BaleHaulPlugin: Plugin = {
    name: "BaleHaul",
    dependencies: [FieldsPlugin, BalingPlugin, MarketPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(haulBales);
        world.resource(DockUsers).push(() => world.resource(BaleHaul).jobs);
    },
};
