import type { Plugin, World } from "@dylanebert/shallot";
import { contractOf, type CropContract, deliveries } from "../contracts/state";
import { cropStands, Harvest, HarvestPlugin } from "../fields/harvest";
import { CROP_TYPES, Fields, type Grain, GRAINS, isGrain } from "../fields";
import type { Point2 } from "../fields/geometry";
import type { Berth } from "../fields/field-work";
import { berthOf, canTurnBack, distance, fetchImplement, findRig, isIdle, nearest, pullerProblem, returnImplement, shelve, unhitch } from "../hitching";
import { Compartment, DREGS, finished, type FlatStorage, type GrainDock, type LoadingPlace, Market, parkVehicle, Silo, stillStands, type Structure, StructuresPlugin } from "../structures";
import { DAYS_PER_MONTH, today } from "../economy/clock";
import { MarketPlugin, markets } from "../economy/market";
import { Terrain } from "../terrain";
import { type Harvester, Puller, TippingBed, Trailer, Truck, VehicleJobs, Vehicles, type Vehicle, VehiclesPlugin, type Waypoint } from "../vehicles";
import { angleDelta } from "../vehicles/rig";
import { driverStays, freeDrivers, lentDrivers } from "../workers";
import { type Load, loaderProblem, LoadingPlugin, Loads, mayLeave, neededLoaders, noLoaderComes, placeFor } from "./loading";
import { backUpTo, DockUsers, reachDock, setOff, travel } from "./trips";
import { counting, GoodsHaul, goodsClaimed, keptOf, saleable } from "./goods-jobs";

/** A combine this full calls for its tank to be emptied where the hauler can pull up without crushing crop. */
const CALL_AT = 0.8;

/** Meters behind the combine where a hauler lines up to pull alongside, and ahead where it is clear of it; more with a semi-trailer (see `rigLength`). */
const LINE_UP = 24;
const PULL_AWAY = 14;
/** Meters from a combine that is done with its field at which a hauler is out of its way. */
const CLEAR_OF = 25;
/** Seconds between two looks at what grain there is to store and sell. */
const LOOK_EVERY = 0.5;
/** Meters straight ahead from a grate before turning off. */
const LEAVE_GRATE = 7;

/** What hauls grain: a truck, or a tractor or semi-truck with a tipping trailer. */
type Hauler = Truck | Puller;

/** "hitching" is a tractor or semi-truck fetching its trailer, and "parking" its own way home after it has brought that back. */
type Stage = "hitching" | "parking" | "fetching" | "filling" | "collecting" | "loading" | "delivering" | "tipping" | "lowering" | "returning";

/** One hauler's work: from a waiting combine to a silo, or from a silo to a market, and home. */
interface HaulJob {
    vehicle: Hauler;
    /** what it pulls, if it has no bed of its own */
    trailer: Trailer | null;
    bed: TippingBed;
    /** the bay it is standing in, before it has set off */
    berth: Berth | null;
    stage: Stage;
    /** the combine it is emptying, or on its way to */
    combine: Harvester | null;
    /** the silo or market it is at, or on its way to, or where it is loaded in front of a flat grain storage */
    dock: GrainDock | LoadingPlace | null;
    /** whether it has the dock's grate, which takes one vehicle at a time */
    docked: boolean;
    /** what it fetches a load to sell from */
    silo: GrainStore | null;
    /** the market its load is for, and the grain and liters it goes to a silo for */
    market: Market | null;
    crop: Grain;
    amount: number;
    /** the market's contract it hauls the farm's grain for, or 0 */
    contract: number;
}

export const Haul = {
    create: () => ({ jobs: [] as HaulJob[], terrainVersion: -1, /** seconds since loads to store and sell were last looked for */ sinceLook: Infinity }),
};

/** The bed a vehicle hauls grain in, or null. */
export function bedOf(vehicle: Vehicle): TippingBed | null {
    if (vehicle instanceof Truck || vehicle instanceof Trailer) return vehicle.bed;
    if (vehicle instanceof Puller && vehicle.implement instanceof Trailer) return vehicle.implement.bed;
    return null;
}

/** The grain in a bed, or null when it is empty or something else is in it. */
const grainIn = (bed: TippingBed): Grain | null => (bed.load > DREGS && isGrain(bed.good) ? bed.good : null);

/** The market a neighbour's grain goes to, or null for the farm's own grain, which may go anywhere. Should the one in the contract be gone, any will do. */
function marketFor(world: World, id: number, from: Point2): Market | null {
    if (!id) return null;
    const all = markets(world);
    const market = contractOf(world, id)?.market;
    return market && all.includes(market) ? market : nearest(all, from);
}

/** The contract a hauler fetches or brings the farm's grain for, while it runs. */
const deliveryOf = (world: World, { contract }: Pick<HaulJob, "contract">): CropContract | null => (contract ? (deliveries(world).find((c) => c.id === contract) ?? null) : null);

/** Whether what a hauler was sent to fetch or bring for a market is over with. */
const calledOff = (world: World, job: HaulJob): boolean => job.contract !== 0 && deliveryOf(world, job) === null;

/** Where the middle of the hauler's bed is, meters ahead of the vehicle's own middle. */
function bedZ({ vehicle, trailer }: HaulJob): number {
    if (vehicle instanceof Truck) return -vehicle.length / 2 + (vehicle.space.from + vehicle.space.to) / 2;
    return -vehicle.reachTo(trailer!);
}

/** Meters more that a hauler with a semi-trailer needs to come into line, and to turn away clear of what it stood beside. */
const rigLength = ({ vehicle, trailer }: Pick<HaulJob, "vehicle" | "trailer">): number => (trailer?.coupling === "plate" ? vehicle.towed : 0);

/** What grain is stored in: a silo, or a compartment of a flat grain storage. */
type GrainStore = Silo | Compartment;
const silos = (world: World): readonly GrainStore[] => finished(world, isSilo);
const isSilo = (s: Structure): s is GrainStore => s instanceof Silo || s instanceof Compartment;
/** The silos a grain can go to: with room, and neither holding another grain nor about to be brought some. */
function openSilos(world: World, crop: Grain): GrainStore[] {
    const { jobs } = world.resource(Haul);
    return silos(world).filter(
        (s) => s.room > DREGS && s.accepts(crop) && !jobs.some((job) => job.dock === s && !job.market && ![null, crop].includes(grainIn(job.bed))),
    );
}

/** The silo to deliver to: the nearest, one nobody is heading for if there is one. One with the grain in it goes before one that is kept for it, and that before an empty one. */
function pickSilo(world: World, from: Point2, crop: Grain): GrainStore | null {
    const { jobs } = world.resource(Haul);
    const all = openSilos(world, crop);
    // A compartment that is being brought the first of it counts as started, or two loads would take two of them.
    const coming = (s: GrainStore) => s instanceof Compartment && jobs.some((job) => job.dock === s && !job.market && grainIn(job.bed) === crop);
    const started = all.filter((s) => s.holds === crop || coming(s));
    const kept = all.filter((s) => s instanceof Compartment && s.reserved === crop);
    const open = [started, kept, all].find((list) => list.length) ?? [];
    const taken = new Set(jobs.flatMap((job) => [job.dock, job.silo]));
    return nearest(open.filter((s) => !taken.has(s)), from) ?? nearest(open, from);
}

const isTrailer = (vehicle: Vehicle): vehicle is Trailer => vehicle instanceof Trailer;

/** A truck, or a tractor or semi-truck with the trailer it is to fetch. */
interface Candidate {
    vehicle: Hauler;
    trailer: Trailer | null;
    bed: TippingBed;
}

/** Who could set out, looked up when first asked and kept for a whole look for work. It holds until a job starts or ends: `changed` then. */
class Parked {
    private machines: readonly Vehicle[] | null = null;
    private free: number | null = null;
    private lent: number | null = null;
    private readonly world: World;

    constructor(world: World) {
        this.world = world;
    }

    /** every machine in its bay */
    get idle(): readonly Vehicle[] {
        return (this.machines ??= this.world.resource(Vehicles).list.filter(isIdle));
    }
    get freeDrivers(): number {
        return (this.free ??= freeDrivers(this.world));
    }
    get lentDrivers(): number {
        return (this.lent ??= lentDrivers(this.world));
    }

    changed(): void {
        this.machines = this.free = this.lent = null;
    }
}

/** The parked truck, or tractor or semi-truck for a parked trailer, nearest a point whose bed will do. Null when there is nobody of `drivers` to drive it. `except` are not to go. */
function findHauler(world: World, near: Point2, suits: (bed: TippingBed, at: Point2) => boolean, parked = new Parked(world), drivers = parked.freeDrivers, except: readonly Vehicle[] = []): Candidate | null {
    if (drivers <= 0) return null;
    const idle = except.length ? parked.idle.filter((v) => !except.includes(v)) : parked.idle;
    const truck = nearest(
        idle.filter((v): v is Truck => v instanceof Truck && suits(v.bed, v.position)),
        near,
    );
    const rig = findRig<Trailer, Puller>(world, near, (v): v is Trailer => isTrailer(v) && suits(v.bed, v.position), undefined, drivers, idle);
    if (rig && (!truck || distance(rig.tractor.position, near) < distance(truck.position, near)))
        return { vehicle: rig.tractor, trailer: rig.implement, bed: rig.implement.bed };
    return truck && { vehicle: truck, trailer: null, bed: truck.bed };
}

/** Which machine is missing to haul grain at all, or null. */
function machineProblem(world: World, purpose: string): string | null {
    const { list } = world.resource(Vehicles);
    if (list.some((v) => v instanceof Truck)) return null;
    const trailers = list.filter(isTrailer);
    if (!trailers.length) return `Buy a grain truck, or a grain trailer, ${purpose}`;
    return pullerProblem(list, trailers, "grain trailer");
}

/** Whether a bed has room for a grain: empty, or with some of the same in it that belongs to the same. */
const fits = (bed: TippingBed, { crop, contract }: Pick<Harvester, "crop" | "contract">) => bed.load <= DREGS || (bed.good === crop && bed.contract === contract && bed.room > DREGS);

/** Whether some hauler can take the grain in a combine's tank now, or will be able to once it is back from what it is doing. */
function canCollect(world: World, tank: Harvester, parked: Parked): boolean {
    if (findHauler(world, [0, 0], (bed) => fits(bed, tank), parked, Infinity)) return true;
    // A parked trailer gets a tractor or semi-truck when one is back from sowing or the like.
    const trailers = parked.idle.filter((v): v is Trailer => isTrailer(v) && fits(v.bed, tank));
    if (world.resource(Vehicles).list.some((v) => v instanceof Puller && trailers.some((t) => v.canTow(t)))) return true;
    // One that is out with other goods comes back empty.
    if (world.resource(GoodsHaul).jobs.some((job) => job.cargo instanceof TippingBed)) return true;
    return world.resource(Haul).jobs.some((job) => {
        // One at another combine comes back once it can tip that load, though its bed may still be empty.
        const { crop, contract } = job.stage === "loading" && job.combine ? job.combine : { crop: grainIn(job.bed), contract: job.bed.contract };
        return (crop !== null && (openSilos(world, crop).length > 0 || marketFor(world, contract, job.vehicle.position) !== null)) || (job.stage !== "loading" && fits(job.bed, tank));
    });
}

/** What is holding up the collection of a grain, for the player, or null. What was cut for a `contract` needs no silo. */
export function haulProblem(world: World, crop: Grain, contract = 0): string | null {
    const machines = machineProblem(world, "to collect the grain");
    if (machines || marketFor(world, contract, [0, 0])) return machines;
    if (!silos(world).length) return "Build a grain silo to unload the grain at";
    if (openSilos(world, crop).length) return null;
    const { grain } = CROP_TYPES[crop];
    if (!silos(world).some((s) => s.accepts(crop))) return `No silo for ${grain}: each ${silos(world).some((s) => s instanceof Compartment) ? "silo or compartment " : ""}holds one grain, so build another or empty one`;
    if (!silos(world).some((s) => s.accepts(crop) && s.room > DREGS)) return "The grain silo is full: build another";
    return null;
}

/** Why a stopped combine is waiting, for the player. */
export function waitingText(world: World, combine: Harvester): string {
    if (combine.rainedOff && (!combine.holding || combine.grain <= DREGS)) return "Combine waiting for dry weather";
    const job = world.resource(Haul).jobs.find((j) => j.combine === combine);
    if (job?.stage === "loading") return `Emptying the combine's tank into the ${job.trailer === null ? "truck" : "trailer"}…`;
    if (job) return `Combine waiting · ${job.vehicle.model.toLowerCase()} on its way`;
    // Its driver is still out with what emptied it.
    if (combine.grain <= DREGS) return "Combine waiting for its driver";
    const problem = haulProblem(world, combine.crop, combine.contract);
    if (!problem && lentDrivers(world) <= 0) return "Combine waiting for a free worker";
    return problem ? `Combine's tank is full. ${problem}` : "Combine waiting for a free trailer or truck";
}

/** The way out of where a hauler stands: a bay, a silo's grate, or from beside a combine. On its way home there is nothing in the way. */
function wayOut(job: HaulJob): Waypoint[] {
    const { vehicle, berth } = job;
    if (berth) {
        job.berth = null;
        return berth.parking.leaveBay(berth.bay, vehicle.length, vehicle.towed);
    }
    if (job.stage === "returning") return [];
    const [x, z] = vehicle.toWorld(0, job.docked ? LEAVE_GRATE : PULL_AWAY + rigLength(job));
    return [{ x, z, maxSpeed: 4, why: job.docked && job.dock ? `Pull away from ${job.dock.spot}` : "Pull away from the combine" }];
}

/** Send a hauler to pull up beside a waiting combine, its bed under the unloading auger. */
function collect(world: World, job: HaulJob, combine: Harvester): void {
    const { vehicle } = job;
    const exit = wayOut(job);
    const from: Point2 = exit.length ? [exit[0]!.x, exit[0]!.z] : vehicle.position;
    const [side, , along] = combine.spout;
    const stop = along - bedZ(job);
    const back = LINE_UP + rigLength(job);
    const lineUp = combine.toWorld(side, stop - back);
    const path = travel(world, vehicle, exit, lineUp, "Line up behind the combine's unloading auger");
    // Coming from ahead of the combine or from its other side, go round the back of it.
    const before = path[path.length - 2] ?? { x: from[0], z: from[1] };
    const dx = before.x - combine.position[0];
    const dz = before.z - combine.position[1];
    const [sin, cos] = [Math.sin(combine.shownHeading), Math.cos(combine.shownHeading)];
    const across = dx * cos - dz * sin;
    if (dx * sin + dz * cos > stop - back) {
        const pass = across < 0 ? -12 : 16;
        const [x, z] = combine.toWorld(pass, stop - back + 6);
        path.splice(-1, 0, { x, z, maxSpeed: path[path.length - 1]!.maxSpeed, why: "Go round the back of the combine" });
        // Swing wide, so it comes back to the line pointing along it.
        const [bx, bz] = combine.toWorld((pass + side) / 2, stop - back - 8);
        path.splice(-1, 0, { x: bx, z: bz, maxSpeed: 4, why: "Swing wide to line up" });
    }
    const [x, z] = combine.toWorld(side, stop);
    setOff(world, vehicle, [...path, { x, z, maxSpeed: 4, why: "Stop under the unloading auger" }]);
    job.stage = "collecting";
    job.combine = combine;
    job.dock = job.silo = job.market = null;
    job.contract = 0;
    job.docked = false;
    vehicle.task = "Collecting grain";
}

/** Send a hauler with its load to the market it is for, or to a silo. Returns false when no silo has room. */
function deliver(world: World, job: HaulJob): boolean {
    const { bed, vehicle } = job;
    const market = marketFor(world, bed.contract, vehicle.position) ?? (job.market && markets(world).includes(job.market) && !calledOff(world, job) ? job.market : null);
    if (!market) job.contract = 0;
    const dock = market ?? pickSilo(world, vehicle.position, grainIn(bed) ?? job.crop);
    if (!dock) return false;
    job.market = market;
    driveTo(world, job, dock);
    job.stage = "delivering";
    vehicle.task = `Taking grain to ${dock.name}`;
    return true;
}

/** Send a hauler to back up to a silo's or market's grate, or to where it is loaded. */
function driveTo(world: World, job: HaulJob, dock: GrainDock | LoadingPlace): void {
    backUpTo(world, job.vehicle, wayOut(job), dock);
    job.dock = dock;
    job.silo = null;
    job.docked = false;
    job.combine = null;
}

/** Liters of a market's order for a grain, or with `contract` for that, that are on their way to it. */
export function onTheWay(world: World, market: Market, crop: Grain, contract = 0): number {
    return world
        .resource(Haul)
        .jobs.filter((job) => job.market === market && job.crop === crop && job.contract === contract && !marketFor(world, job.bed.contract, market.position))
        .reduce((sum, job) => sum + (job.stage === "hitching" || job.stage === "fetching" || job.stage === "filling" ? Math.max(job.amount, job.bed.load) : job.bed.load), 0);
}

/** Liters in a silo that no hauler is coming for. */
const spare = (world: World, silo: GrainStore): number => silo.grain - grainClaimed(world, silo) - (silo.holds ? goodsClaimed(world, silo, silo.holds) : 0);
/** Liters in a silo that are still to be fetched for a market. */
export const grainClaimed = (world: World, silo: unknown): number => world.resource(Haul).jobs.reduce((sum, job) => sum + (job.silo === silo && job.market ? Math.max(0, job.amount - job.bed.load) : 0), 0);

/** A load to sell: the market it is for, and the silo it is in. */
interface Sale {
    market: Market;
    crop: Grain;
    silo: GrainStore;
    amount: number;
    /** the market's contract it is for, or 0 */
    contract: number;
}

/** Days before the end of a contract from when any load for it is worth a trip. */
const LAST_DAYS = 15;

/** What a market is still to be brought, and the silos it can come from. */
interface Offer {
    market: Market;
    crop: Grain;
    contract: number;
    /** liters it still takes, and most liters the farm lets go */
    need: number;
    most: number;
    /** whether any load is worth a trip */
    soon: boolean;
    /** the silos with that grain, and the liters in each that no hauler is coming for */
    from: { silo: GrainStore; spare: number }[];
}

/**
 * Everything there is to sell, what was promised first. It is the same for every hauler, so it is worked out once for
 * all that look for a load: it holds until a hauler is given one or moves grain.
 */
const offers = (world: World): Offer[] => counting(world, () => listOffers(world));
function listOffers(world: World): Offer[] {
    const stock = new Map<Grain, Offer["from"]>();
    for (const silo of silos(world)) {
        const crop = silo.holds;
        if (!crop || (silo instanceof Compartment && loaderProblem(world, silo.building))) continue;
        if (!stock.has(crop)) stock.set(crop, []);
        stock.get(crop)!.push({ silo, spare: spare(world, silo) });
    }
    const list: Offer[] = [];
    const add = (offer: Omit<Offer, "from" | "need">, need: () => number) => {
        const from = (stock.get(offer.crop) ?? []).filter((source) => source.spare > 0);
        if (!from.length) return;
        const left = need();
        if (left > DREGS) list.push({ ...offer, need: left, from });
    };
    if (!stock.size) return list;
    const all = markets(world);
    for (const { id, market, crop, amount, delivered, by } of deliveries(world)) {
        if (!all.includes(market)) continue;
        const soon = by - today(world) < LAST_DAYS / DAYS_PER_MONTH;
        add({ market, crop, contract: id, most: Infinity, soon }, () => amount - delivered - onTheWay(world, market, crop, id));
    }
    for (const market of all)
        for (const crop of GRAINS) {
            const { order } = market.trade[crop];
            const sources = stock.get(crop);
            if (!order || !sources) continue;
            const most = saleable(world, crop, order.left, sources.reduce((sum, source) => sum + source.spare, 0));
            add({ market, crop, contract: 0, most, soon: false }, () => order.left - onTheWay(world, market, crop));
        }
    return list;
}

/** A load worth hauling with a bed from where it is, or null. */
function findSale(bed: TippingBed, from: Point2, open: readonly Offer[]): Sale | null {
    if (bed.load > DREGS) return null;
    for (const { market, crop, contract, need, most, soon, from: sources } of open) {
        // The end of an order is worth any trip; otherwise wait until there is half a load.
        const least = Math.min(need, soon ? 2 * DREGS : bed.capacity / 2);
        if (most < least) continue;
        const silo = nearest(sources.filter((source) => source.spare >= least).map((source) => source.silo), from);
        if (silo) return { market, crop, silo, contract, amount: Math.min(need, bed.room, sources.find((source) => source.silo === silo)!.spare, most) };
    }
    return null;
}

/** Send a hauler to a silo for a load to sell. Returns false when nothing is to be sold. */
function fetchSale(world: World, job: HaulJob, sale = findSale(job.bed, job.vehicle.position, offers(world))): boolean {
    if (!sale) return false;
    driveTo(world, job, sale.silo instanceof Compartment ? placeFor(world, sale.silo.building) : sale.silo);
    claim(job, sale);
    job.stage = "fetching";
    job.vehicle.task = `Fetching ${CROP_TYPES[sale.crop].grain} from ${sale.silo.name}`;
    return true;
}

/** Keep a load for a hauler, so that no other comes for it. */
function claim(job: HaulJob, { market, crop, silo, amount, contract }: Sale): void {
    Object.assign(job, { market, crop, amount, contract, silo });
}

/** What keeps a market's order for a grain from being filled, for the player, or null. */
export function saleProblem(world: World, market: Market, crop: Grain): string | null {
    const { order } = market.trade[crop];
    if (!order || onTheWay(world, market, crop) > 0) return null;
    return fetchProblem(world, market, crop, order.left);
}

/** The flat grain storages that a grain has to come from: none if there is a silo with it. */
function floorsWith(world: World, crop: Grain): FlatStorage[] {
    const from = silos(world).filter((s) => s.holds === crop);
    return from.every((s) => s instanceof Compartment) ? [...new Set(from.map((s) => s.building))] : [];
}

/** What keeps an amount of a grain in the silos from going to a market, for the player, or null. */
export function fetchProblem(world: World, market: Market, crop: Grain, amount: number): string | null {
    const machines = machineProblem(world, "to haul the grain");
    if (machines) return machines;
    if (!silos(world).length) return "Build a grain silo to sell from";
    if (!silos(world).some((s) => s.holds === crop)) return `There is no ${CROP_TYPES[crop].grain} in the silos`;
    if (!saleable(world, crop, amount, silos(world).reduce((sum, s) => sum + (s.holds === crop ? s.grain : 0), 0))) return `The ${CROP_TYPES[crop].grain} there is, is kept for your animals`;
    const problems = silos(world).flatMap((s) => (s.holds !== crop ? [] : s instanceof Compartment ? [loaderProblem(world, s.building)] : [null]));
    if (!problems.includes(null)) return problems[0]!;
    if (freeDrivers(world) <= 0) return "Waiting for a free worker";
    const loaders = neededLoaders(world, floorsWith(world, crop));
    if (loaders.length && !findHauler(world, market.position, () => true, undefined, undefined, loaders)) return "Waiting for a free truck or tractor: the one with the front loader has to load";
    if (!findHauler(world, market.position, () => true)) return "Waiting for a free truck or trailer";
    return "Waiting for more grain, or an empty truck or trailer";
}

/** Send a hauler back to its bay, or to its trailer's. */
function goHome(world: World, job: HaulJob): void {
    const { vehicle, trailer } = job;
    const exit = wayOut(job);
    job.stage = "returning";
    job.combine = job.dock = job.silo = job.market = null;
    job.contract = 0;
    job.docked = false;
    if (vehicle instanceof Puller) {
        const last = exit[exit.length - 1];
        return returnImplement(world, { tractor: vehicle, implement: trailer! }, { from: last ? [last.x, last.z] : vehicle.position, exit });
    }
    vehicle.task = "Returning to its space";
    const home = berthOf(world, vehicle);
    if (!home) return vehicle.drive([]);
    const { parking, bay } = home;
    const back = travel(world, vehicle, exit, parking.apron(bay, vehicle.length), "Reach the front of the bay");
    // The swing into the bay takes the place of the last leg's end.
    back.pop();
    setOff(world, vehicle, [...back, ...parking.enterBay(bay, vehicle.length)]);
}

/** What a tractor or semi-truck does with the trailer it has just hitched: what it was sent out for, if that still wants doing. */
function setOut(world: World, job: HaulJob): void {
    const { combine, market, crop, contract, silo } = job;
    job.combine = job.dock = job.silo = job.market = null;
    if (combine && waitingCombines(world).includes(combine)) return collect(world, job, combine);
    if (market && (contract ? deliveryOf(world, job) : market.trade[crop].order) && silo && silos(world).includes(silo) && silo.holds === crop) {
        fetchSale(world, job, { market, crop, silo, contract, amount: job.amount });
        return;
    }
    next(world, job);
}

/**
 * What a hauler does once it is free: its load to where it goes, else the next waiting combine, else a load to sell,
 * else home. One whose driver a combine waits for doesn't go to market, and one whose driver is leaving goes home.
 */
function next(world: World, job: HaulJob): void {
    const waiting = waitingCombines(world);
    if (job.bed.load > DREGS && deliver(world, job)) return;
    const stays = driverStays(world, job.vehicle);
    const combine = stays ? nearest(waiting.filter((c) => fits(job.bed, c)), job.vehicle.position) : null;
    if (combine) collect(world, job, combine);
    else if (!stays || freeDrivers(world) < 0 || !fetchSale(world, job)) goHome(world, job);
}

/** Combines standing still with grain, and no hauler on its way. */
function waitingCombines(world: World): Harvester[] {
    const served = new Set(world.resource(Haul).jobs.map((job) => job.combine));
    return world
        .resource(Harvest)
        .jobs.filter((job) => !job.done && job.vehicle.holding && job.vehicle.speed === 0)
        .filter((job) => job.vehicle.grain > DREGS && !served.has(job.vehicle))
        .map((job) => job.vehicle);
}

/** Stop each combine when its tank needs emptying or its field is done, and let it go on when it is empty enough. Only with `look` are haulers looked for. */
function directCombines(world: World, look: boolean, parked: Parked): void {
    const { jobs } = world.resource(Haul);
    /** `lentDrivers`, counted again once a combine has set off. */
    let drivers: number | null = null;
    for (const { vehicle, crop, contract, workFrom, workTo, done, stage } of world.resource(Harvest).jobs) {
        if (done || stage !== "working") continue;
        const full = vehicle.grain / vehicle.grainTankCapacity;
        if (!vehicle.holding) {
            // Empty the tank before leaving the field.
            // And before cutting anything, if there is still another grain in it, or somebody else's.
            const other = vehicle.grain > DREGS && (vehicle.crop !== crop || vehicle.contract !== contract);
            if (other && vehicle.target < workFrom) vehicle.stopAt = workFrom;
            else if (vehicle.target < workTo) vehicle.stopAt = workTo;
            // Straight along its lane, so a hauler can pull up beside it.
            const straight = Math.abs(angleDelta(vehicle.shownHeading, vehicle.heading)) < 0.02;
            if (!vehicle.working || !straight || full < CALL_AT) continue;
            if (full >= 1) vehicle.holding = true;
            if (vehicle.holding || !look) continue;
            const [side, , along] = vehicle.spout;
            const clear = [-12, -4, 4].every((z) => !cropStands(world, ...vehicle.toWorld(side, along + z)));
            if (clear && findHauler(world, vehicle.position, (bed) => fits(bed, vehicle), parked)) vehicle.holding = true;
            continue;
        }
        if (vehicle.speed > 0 || jobs.some((job) => job.combine === vehicle)) continue;
        const finished = vehicle.target >= workTo;
        const mixing = vehicle.grain > DREGS && (vehicle.crop !== crop || vehicle.contract !== contract);
        // It may turn any way from here: let a hauler beside it get clear first.
        const beside = ({ vehicle: hauler, trailer }: HaulJob) => hauler.moving && Math.hypot(hauler.position[0] - vehicle.position[0], hauler.position[1] - vehicle.position[1]) < CLEAR_OF + rigLength({ vehicle: hauler, trailer });
        if (finished && jobs.some(beside)) continue;
        // Its driver may be out with what emptied it.
        drivers ??= lentDrivers(world);
        if (drivers <= 0) continue;
        if (!(vehicle.grain <= DREGS || (finished ? look && !canCollect(world, vehicle, parked) : full < CALL_AT && !mixing))) continue;
        vehicle.holding = false;
        drivers = null;
    }
}

/** Liters a hauler is still to be loaded with. */
const toLoad = ({ amount, bed }: HaulJob): number => Math.min(amount - bed.load, bed.room);

/** What haulers are to be loaded with from the floor of a flat grain storage. */
const floorLoads = (world: World): Load[] =>
    world.resource(Haul).jobs.flatMap((job) => {
        const { vehicle, trailer, bed, silo, dock, stage } = job;
        if (!(silo instanceof Compartment)) return [];
        const put = (liters: number, crop: Grain) => {
            bed.load += liters;
            bed.good = crop;
            bed.contract = 0;
        };
        return [{ vehicle, from: silo, place: stage === "filling" ? (dock as LoadingPlace) : null, at: trailer ? trailer.position : vehicle.toWorld(0, bedZ(job)), left: toLoad(job), put }];
    });

/** Move one job along. */
function advanceJob(world: World, job: HaulJob, seconds: number): void {
    const { vehicle, bed, combine, dock } = job;
    /** Whether the building it goes to is still there. */
    const stands = (at: Structure | null) => (at instanceof Market ? markets(world).includes(at) : at !== null && stillStands(world, at));
    switch (job.stage) {
        case "hitching": {
            if (vehicle.moving) return;
            const { trailer } = job;
            (vehicle as Puller).couple(trailer!);
            job.berth = berthOf(world, trailer!);
            return setOut(world, job);
        }
        case "parking":
            if (!vehicle.moving) parkVehicle(world, vehicle);
            return;
        case "collecting":
        case "loading": {
            if (job.stage === "collecting") {
                if (vehicle.moving) return;
                job.stage = "loading";
                vehicle.task = "Loading grain";
            }
            const harvest = world.resource(Harvest).jobs.find((h) => h.vehicle === combine && !h.done);
            const ready = combine !== null && !!harvest && combine.holding;
            if (ready && combine.grain > 0 && fits(bed, combine) && bed.room > 0) {
                combine.unloading = true;
                if (combine.augerOut < 1) return;
                const amount = Math.min(combine.unloadRate * seconds, combine.grain, bed.room);
                combine.grain -= amount;
                bed.load += amount;
                job.crop = bed.good = combine.crop;
                bed.contract = combine.contract;
                return;
            }
            if (combine) combine.unloading = false;
            job.combine = null;
            return next(world, job);
        }
        case "fetching":
        case "delivering": {
            // Its silo or market was pulled down on the way: find something else to do.
            if (!job.docked && !(stands(dock) && (!job.silo || stands(job.silo)))) return next(world, job);
            if (calledOff(world, job)) return next(world, job);
            reachDock(world, job, vehicle);
            if (vehicle.moving) return;
            const tipping = job.stage === "delivering";
            job.stage = tipping ? "tipping" : "filling";
            vehicle.task = `${tipping ? "Tipping" : "Loading"} at ${dock!.name}`;
            return;
        }
        case "filling": {
            // The order may have been stopped since it set out: what is loaded by then is sold.
            const wanted = job.contract ? deliveryOf(world, job) : job.market?.trade[job.crop].order;
            const silo = stands(job.silo) && wanted && job.silo!.holds === job.crop ? job.silo : null;
            if (job.silo instanceof Compartment) {
                // A loader brings it, see ./loading.
                if (silo && toLoad(job) > 1 && silo.grain + (silo as Compartment).lifted > 1 && !noLoaderComes(world, job.silo.building)) return;
                return mayLeave(world, vehicle) ? next(world, job) : undefined;
            }
            const amount = silo ? Math.min((silo as Silo).loadRate * seconds, silo.grain, job.amount - bed.load) : 0;
            if (amount <= 1e-6) return next(world, job);
            silo!.grain -= amount;
            bed.load += amount;
            bed.good = job.crop;
            bed.contract = 0;
            return;
        }
        case "tipping": {
            const crop = bed.good as Grain;
            const grate = dock as GrainDock;
            const open = stands(dock) && grate.accepts(crop) && !calledOff(world, job);
            // Another grain is still running off the grate.
            if (open && bed.tip === 0 && !grate.clearFor(crop)) return;
            bed.raised = open && bed.load > 0 && grate.room > 0;
            if (!bed.raised) {
                job.stage = "lowering";
                return;
            }
            const amount = Math.min(bed.flow * seconds, bed.load, grate.room);
            bed.load -= amount;
            if (amount > 0) grate.receive(amount, crop);
            if (dock instanceof Market && amount > 0) {
                const contract = job.contract ? deliveryOf(world, job) : contractOf(world, bed.contract);
                // The market pays the neighbour for theirs, and the player for what it has a contract for once that is done.
                const settled = contract?.kind === "deliver" ? Math.min(amount, contract.amount - contract.delivered) : bed.contract ? amount : 0;
                dock.settled += settled;
                if (contract) contract.delivered += settled;
                if (settled > 0) return;
            }
            // An order that is filled is done with.
            const trade = dock instanceof Market ? dock.trade[crop] : null;
            if (trade?.order) {
                trade.order.left -= amount;
                if (trade.order.left <= DREGS) trade.order = null;
            }
            return;
        }
        case "lowering":
            bed.raised = false;
            if (bed.tip > 0) return;
            if (bed.load <= DREGS) bed.contract = 0;
            return next(world, job);
        case "returning":
            if (vehicle.moving) return;
            if (!(vehicle instanceof Puller)) return parkVehicle(world, vehicle);
            job.stage = "parking";
            unhitch(world, { tractor: vehicle, implement: job.trailer! });
    }
}

/** Run grain collection for a stretch of time: combines, haulers, silos and markets. */
export function haulStep(world: World, seconds: number): void {
    const haul = world.resource(Haul);
    const terrain = world.resource(Terrain);
    if (haul.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept.
        haul.terrainVersion = terrain.version;
        for (const job of haul.jobs) {
            job.bed.reset();
            if (job.vehicle instanceof Puller) shelve(world, { tractor: job.vehicle, implement: job.trailer! });
            else parkVehicle(world, job.vehicle);
        }
        haul.jobs = [];
    }
    for (const dock of [...silos(world), ...markets(world)]) dock.drain(seconds);
    // Looking through the machines is dear on a large farm, and can wait a moment.
    haul.sinceLook += seconds;
    const look = haul.sinceLook >= LOOK_EVERY - 1e-6;
    if (look) haul.sinceLook = 0;
    const parked = new Parked(world);
    directCombines(world, look, parked);
    // One that has set off no longer lends its driver.
    parked.changed();
    /** Give a parked hauler a job. A tractor or semi-truck fetches its trailer first, while `job` keeps what it is for. */
    const start = ({ vehicle, trailer, bed }: Candidate): HaulJob => {
        const job: HaulJob = { vehicle, trailer, bed, berth: null, stage: "returning", combine: null, dock: null, docked: false, silo: null, market: null, crop: grainIn(bed) ?? "wheat", amount: 0, contract: 0 };
        haul.jobs.push(job);
        parked.changed();
        if (vehicle instanceof Puller) {
            job.stage = "hitching";
            fetchImplement(world, { tractor: vehicle, implement: trailer! }, "Hauling grain");
        } else {
            job.berth = berthOf(world, vehicle);
            vehicle.engaged = true;
        }
        return job;
    };
    /** Haulers on their way home that can take something else on. */
    const passing = (suits: (bed: TippingBed) => boolean) => haul.jobs.filter((job) => job.stage === "returning" && canTurnBack(job.vehicle) && driverStays(world, job.vehicle) && suits(job.bed));
    for (const combine of look ? waitingCombines(world) : []) {
        const suits = (bed: TippingBed) => fits(bed, combine);
        const returning = passing(suits);
        const near = nearest(returning.map((job) => job.vehicle), combine.position);
        const found = findHauler(world, combine.position, suits, parked, parked.lentDrivers);
        const turnsBack = near && (!found || distance(near.position, combine.position) <= distance(found.vehicle.position, combine.position));
        const job = turnsBack ? returning.find((j) => j.vehicle === near)! : found && start(found);
        if (!job) continue;
        if (job.stage === "hitching") job.combine = combine;
        else collect(world, job, combine);
    }
    if (look) findWork(world, passing, start, parked);
    for (const job of haul.jobs) advanceJob(world, job, seconds);
    haul.jobs = haul.jobs.filter((job) => job.vehicle.task !== null);
}

/** Bring in the grain that waits in beds, and send whoever is free to market: `passing` finds those on their way home, `start` has a parked one set out. */
function findWork(world: World, passing: (suits: (bed: TippingBed) => boolean) => HaulJob[], start: (found: Candidate) => HaulJob, parked: Parked): void {
    // Grain brought home for want of a silo goes to one as soon as there is one.
    const full = (bed: TippingBed) => {
        const crop = grainIn(bed);
        return crop !== null && (openSilos(world, crop).length > 0 || marketFor(world, bed.contract, [0, 0]) !== null);
    };
    for (const job of passing(full)) deliver(world, job);
    for (let found = findHauler(world, [0, 0], full, parked); found; found = findHauler(world, [0, 0], full, parked)) {
        const job = start(found);
        if (job.stage !== "hitching") deliver(world, job);
    }
    // Whoever is left takes grain to market. What there is to take is looked up first: with nothing to sell, nobody is asked.
    if (parked.freeDrivers < 0) return;
    let open = offers(world);
    for (const job of passing((bed) => bed.load <= DREGS)) {
        if (!open.length) return;
        if (fetchSale(world, job, findSale(job.bed, job.vehicle.position, open))) open = offers(world);
    }
    for (const market of markets(world))
        while (open.length) {
            const floors = [...new Set(open.flatMap(({ from }) => from.flatMap(({ silo }) => (silo instanceof Compartment ? [silo.building] : []))))];
            const loaders = neededLoaders(world, floors);
            const found = findHauler(world, market.position, (bed, at) => findSale(bed, at, open) !== null, parked, undefined, loaders);
            if (!found && loaders.length) {
                // The tractor that has to load can still haul from the silos.
                open = open.map((offer) => ({ ...offer, from: offer.from.filter(({ silo }) => silo instanceof Silo) })).filter(({ from }) => from.length);
                continue;
            }
            // Whether a load suits a hauler doesn't hang on the market it is looked for from.
            if (!found) return;
            const sale = findSale(found.bed, (found.trailer ?? found.vehicle).position, open)!;
            const job = start(found);
            if (job.stage === "hitching") claim(job, sale);
            else fetchSale(world, job, sale);
            open = offers(world);
        }
}

export const HaulPlugin: Plugin = {
    name: "Haul",
    dependencies: [HarvestPlugin, MarketPlugin, StructuresPlugin, VehiclesPlugin, LoadingPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(haulStep);
        world.resource(DockUsers).push(() => world.resource(Haul).jobs);
        world.resource(Loads).push(floorLoads);
    },
};
