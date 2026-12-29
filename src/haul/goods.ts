import type { Plugin, World } from "@dylanebert/shallot";
import { BALE_SIZES, isBaleGood } from "../bales/stack";
import { deliverTo, MarketPlugin, markets } from "../economy/market";
import { isGrain } from "../fields/crop-types";
import type { Point2 } from "../fields/geometry";
import { amountText, type Carried, type Good, goodName, GOODS, lotOf, MARKET_GOODS, type MarketGood } from "../goods";
import { berthOf, canTurnBack, distance, fetchImplement, findRig, isIdle, nearest, pullerProblem, returnImplement, shelve, unhitch } from "../hitching";
import { Compartment, DREGS, dregsOf, type FlatStorage, HayShelter, isStore, Market, parkVehicle, stillStands, type LoadingPlace, type StoreDock, storesFor, storesWith, StructuresPlugin } from "../structures";
import { Terrain } from "../terrain";
import { BaleTrailer, type BarnUse, BarnWagon, BoxTrailer, Carrier, type Cargo, cargoOf, type Implement, LivestockTrailer, type Puller, Tanker, TippingBed, Tractor, Trailer, Truck, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin, type Waypoint } from "../vehicles";
import { driverStays, freeDrivers } from "../workers";
import { grainClaimed, HaulPlugin, onTheWay, saleProblem } from ".";
import { BaleHaulPlugin, baleSaleProblem, balesOnTheWay, baleWeightClaimed } from "./bales";
import { counting, type Destination, goodsClaimed, GoodsHaul, type GoodsJob } from "./goods-jobs";
import { type Load as FloorLoad, loaderProblem, LoadingPlugin, Loads, mayLeave, neededLoaders, noLoaderComes, placeFor } from "./loading";
import { backUpTo, DockUsers, reachDock, setOff, travel } from "./trips";

export { type Destination, GoodsHaul, KeptGoods, keptOf } from "./goods-jobs";

/**
 * Goods on the road: whatever a store or a market asks for is fetched from a store that has it, by a truck, or a tractor or semi-truck
 * with the right trailer. Grain from the field, grain to market, straw and hay to market go their own ways, see ./index and ./bales.
 */

/** Something that wants a load of a good. */
export interface GoodsRequest {
    good: Good;
    to: Destination;
    /** how much it wants, what is on its way to it included (see `comingTo`) */
    amount: number;
    /** the stores it may come from; by default any that give it (`Store.gives`) */
    from?: readonly StoreDock[];
    /** higher ones are served first; a market's orders have 0 */
    priority?: number;
    /** the least that is worth a trip, when less is there than it wants; by default a tenth of a load, but no more than 500 */
    least?: number;
}

/** What asks for goods: lists of requests, asked for anew at every step. Push your own in a plugin's `initialize`. */
export const GoodsRequests = { create: () => [sellOrders] as ((world: World) => readonly GoodsRequest[])[] };

/** The orders of markets for what isn't grain or in bales. */
function sellOrders(world: World): GoodsRequest[] {
    return markets(world).flatMap((to) =>
        MARKET_GOODS.filter((good) => !isGrain(good) && !isBaleGood(good) && to.trade[good].order).map((good): GoodsRequest => ({ good, to, amount: to.trade[good].order!.left, least: SALE_WORTH / (GOODS[good].price / lotOf(good)) })),
    );
}

/** Euros that are worth a trip to market, if there isn't half a load. */
const SALE_WORTH = 3000;
/** How much of each kind of goods goes on or off in a second: liters, kg or animals. */
const HANDLING: Record<Carried, number> = { bulk: 350, liquid: 100, pallet: 110, bale: 110, livestock: 0.35 };
/** How many times as fast the wagons that serve barns are filled and emptied. */
const WAGON_SPEED = 2.5;
/** Seconds between two looks at what there is to haul. */
const LOOK_EVERY = 0.5;
/** Meters straight ahead from a dock before turning off. */
const LEAVE = 9;
/** Goods that aren't measured out: an amount to wait for before some goes on or off. */
const PIECE: Partial<Record<Carried, number>> = { livestock: 1, bale: 300 };

/** How much of a good is on its way to somewhere. */
export function comingTo(world: World, to: Destination, good: Good): number {
    if (to instanceof Market && isGrain(good)) return onTheWay(world, to, good);
    if (to instanceof Market && isBaleGood(good)) return balesOnTheWay(world, to, good);
    return world
        .resource(GoodsHaul)
        .jobs.filter((job) => job.to === to && job.good === good)
        .reduce((sum, { stage, amount, cargo }) => sum + (["hitching", "fetching", "loading"].includes(stage) ? Math.max(amount, cargo.amount) : cargo.amount), 0);
}

/** Every request there is, the most pressing first. */
const requests = (world: World): GoodsRequest[] =>
    counting(world, () => world.resource(GoodsRequests).flatMap((list) => list(world)))
        .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));

const standsYet = (world: World, dock: Destination) => stillStands(world, dock);

/** How much of a good in a store nobody is coming for: none of what only a loader could get out, while there is none. */
const spare = (world: World, store: StoreDock, good: Good): number =>
    store instanceof Compartment && loaderProblem(world, store.building) ? 0 :
    store.stockOf(good) - goodsClaimed(world, store, good) - (isBaleGood(good) ? baleWeightClaimed(world, store, good) : isGrain(good) ? grainClaimed(world, store) : 0);

/**
 * What there is to fetch and what is asked for, looked up once for all the machines that are considered for it.
 * It holds until a job starts, ends or moves goods.
 */
class Search {
    private readonly stocked = new Map<Good, { store: StoreDock; spare: number }[]>();
    private readonly needs = new Map<GoodsRequest, { need: number; sources: { store: StoreDock; spare: number }[] }>();

    private readonly world: World;
    /** whether what lies on a floor counts */
    private readonly floors: boolean;

    constructor(world: World, floors = true) {
        this.world = world;
        this.floors = floors;
    }

    /** The stores a good may be fetched from, with how much of it nobody is coming for. */
    stores(good: Good): { store: StoreDock; spare: number }[] {
        let known = this.stocked.get(good);
        if (!known) this.stocked.set(good, (known = storesWith(this.world, good).filter((store) => this.floors || !(store instanceof Compartment)).map((store) => ({ store, spare: spare(this.world, store, good) }))));
        return known;
    }

    /** How much is still to be brought for a request, 0 when who asked is gone, and the stores it can be filled from. */
    of(request: GoodsRequest): { need: number; sources: { store: StoreDock; spare: number }[] } {
        let known = this.needs.get(request);
        if (!known) {
            const { good, to, from, amount } = request;
            const need = standsYet(this.world, to) ? amount - comingTo(this.world, to, good) : 0;
            const sources = need > 0 ? this.stores(good).filter(({ store }) => store !== to && (!from || from.includes(store))) : [];
            this.needs.set(request, (known = { need, sources }));
        }
        return known;
    }
}

/** The stores a request can be filled from. */
const sources = (world: World, { good, to, from }: GoodsRequest): StoreDock[] => storesWith(world, good).filter((store) => store !== to && (!from || from.includes(store)));

/** A load to haul: from where to where. */
interface Load {
    good: Good;
    to: Destination;
    from: StoreDock;
    amount: number;
}

/** Whether something is as good as empty. Less than a bale doesn't go back to the shelter: when no barn wants it, it is swept out for the next load. */
const isEmpty = ({ use, good, amount }: Cargo) => amount <= dregsOf(good) || (use !== undefined && isBaleGood(good) && amount < BALE_SIZES.medium.mass);

/** Whether something can take a load of a good: it is made for it, and empty or with some of the same in it. */
const takes = (cargo: Cargo, good: Good) => cargo.capacityOf(good) > 0 && (isEmpty(cargo) || (cargo.good === good && cargo.roomFor(good) > dregsOf(good)));

/** Whether somewhere takes a good from a cargo like this: barns are fed and bedded down by their own wagons, which bring nothing to anyone else. */
const serves = (cargo: Cargo, to: Destination, good: Good) => (cargo.use ?? null) === wagonFor(to, good);
/** What kind of wagon alone may bring somewhere a good, or null. */
const wagonFor = (to: Destination, good: Good): BarnUse | null => (isStore(to) && to.broughtBy?.(good)) || null;

/** The load to fetch with a vehicle from where it is, of those asked for, or null. */
function findLoad(world: World, wanted: readonly GoodsRequest[], cargo: Cargo, at: Point2, search = new Search(world)): Load | null {
    if (!isEmpty(cargo)) return null;
    for (const request of wanted) {
        const { good, to } = request;
        if (!takes(cargo, good) || !serves(cargo, to, good)) continue;
        const whole = GOODS[good].unit === "head" ? (amount: number) => Math.floor(amount + 1e-6) : (amount: number) => amount;
        const capacity = cargo.capacityOf(good);
        const found = search.of(request);
        const need = whole(found.need);
        if (need < (GOODS[good].unit === "head" ? 1 : DREGS)) continue;
        // What asks for no more than is left on board has just been brought that.
        if (cargo.good === good && cargo.amount > dregsOf(good) && need <= cargo.amount + dregsOf(good)) continue;
        // The end of what it wants is worth any trip.
        const least = Math.min(need, to instanceof Market ? capacity / 2 : capacity, request.least ?? Math.min(capacity / 10, 500));
        const enough = Math.max(least, PIECE[GOODS[good].carried] === 1 ? 1 : DREGS);
        const from = nearest(found.sources.filter((source) => whole(source.spare) >= enough).map(({ store }) => store), at);
        if (from) return { good, to, from, amount: whole(Math.min(need, capacity, found.sources.find(({ store }) => store === from)!.spare)) };
    }
    return null;
}

/** Somewhere to take what is already on a vehicle: to who asked for it, else to whoever wants it or has room for it. */
function findPlace(world: World, wanted: readonly GoodsRequest[], cargo: Cargo, at: Point2, first: Destination | null = null): Destination | null {
    const { good, amount } = cargo;
    if (amount <= dregsOf(good)) return null;
    // There has to be room for a tenth of what it keeps, or it would come back for every liter.
    // A barn's wagon brings back to a store what no barn wants any more.
    const fits = (to: Destination) => serves(cargo, to, good) || (cargo.use !== undefined && isStore(to) && wagonFor(to, good) === null);
    const whole = (to: Destination) => !(to instanceof HayShelter) || amount >= BALE_SIZES.medium.mass;
    const open = (to: Destination) => standsYet(world, to) && fits(to) && whole(to) && (isStore(to) ? to.goods.includes(good) && to.spaceFor(good) >= Math.max(dregsOf(good), Math.min(amount, to.capacityOf(good) / 10)) : to instanceof Market && GOODS[good].sold);
    if (first && open(first)) return first;
    return wanted.find((request) => request.good === good && open(request.to))?.to ?? nearest(storesFor(world, good, dregsOf(good)).filter(open), at);
}

/** Whether a vehicle carries goods as this does: not grain that ./index brings home, nor bales. */
const ours = (vehicle: Vehicle, cargo: Cargo) => (vehicle instanceof Truck || vehicle instanceof Trailer ? !(cargo.amount > DREGS && isGrain(cargo.good)) : !(vehicle instanceof BaleTrailer && (vehicle.selfLoading || vehicle.count > 0)));

/** A truck, or a tractor or semi-truck with what it is to fetch. */
interface Candidate {
    vehicle: Truck | Puller;
    trailer: Implement | null;
}

/** Who could set out, looked up once for all there is to haul. It holds until a job starts or ends. */
interface Parked {
    drivers: number;
    /** every machine in its bay */
    idle: Vehicle[];
    /** those that carry goods, with what they carry them in */
    carriers: Map<Vehicle, Cargo>;
}

function lookParked(world: World): Parked {
    const parked: Parked = { drivers: freeDrivers(world), idle: [], carriers: new Map() };
    if (parked.drivers <= 0) return parked;
    for (const vehicle of world.resource(Vehicles).list) {
        if (!isIdle(vehicle)) continue;
        parked.idle.push(vehicle);
        const cargo = vehicle instanceof Carrier ? null : cargoOf(vehicle);
        if (cargo && ours(vehicle, cargo)) parked.carriers.set(vehicle, cargo);
    }
    return parked;
}

/** The parked truck, or tractor or semi-truck for a parked trailer, nearest a point whose cargo will do. */
function findCarrier(world: World, near: Point2, suits: (cargo: Cargo, at: Point2) => boolean, { drivers, idle, carriers }: Parked = lookParked(world)): Candidate | null {
    if (drivers <= 0) return null;
    const will: Vehicle[] = [];
    for (const [vehicle, cargo] of carriers) if (suits(cargo, vehicle.position)) will.push(vehicle);
    if (!will.length) return null;
    const truck = nearest(will.filter((v) => v instanceof Truck), near);
    const rig = findRig<Trailer | BaleTrailer | Tanker | BoxTrailer | LivestockTrailer | BarnWagon, Puller>(world, near, (v): v is Trailer | BaleTrailer | Tanker | BoxTrailer | LivestockTrailer | BarnWagon => !(v instanceof Truck) && will.includes(v), undefined, drivers, idle);
    if (rig && (!truck || distance(rig.tractor.position, near) < distance(truck.position, near))) return { vehicle: rig.tractor, trailer: rig.implement };
    return truck && { vehicle: truck, trailer: null };
}

/** What hauls each kind of goods, as the player buys it. */
const CARRIERS: Record<Carried, [match: (v: Vehicle) => boolean, name: string]> = {
    bulk: [(v) => v instanceof Trailer, "grain trailer"],
    liquid: [(v) => v instanceof Tanker, "tanker"],
    pallet: [(v) => v instanceof BoxTrailer || (v instanceof BaleTrailer && !v.selfLoading), "bale trailer or box semi-trailer"],
    bale: [(v) => v instanceof BaleTrailer && !v.selfLoading, "bale trailer"],
    livestock: [(v) => v instanceof LivestockTrailer, "livestock trailer"],
};

/** What the wagons that serve barns are called, and what they do, for the player. */
const WAGONS: Record<BarnUse, [name: string, does: string]> = { feed: ["feed mixer wagon", "bring the animals"], bedding: ["straw blower", "bed the animals down with"] };

/** Which machine is missing to haul a good at all, for the player, or null; `use` for what only a barn's wagon may bring. */
export function carrierProblem(world: World, good: Good, use: BarnUse | null = null): string | null {
    const { list } = world.resource(Vehicles);
    if (use) {
        const [name, does] = WAGONS[use];
        const wagons = list.filter((v): v is BarnWagon => v instanceof BarnWagon && v.use === use);
        if (!wagons.length) return `Buy a ${name} to ${does} ${isGrain(good) ? "grain" : goodName(good)}`;
        return list.some((v) => v instanceof Tractor && wagons.some((w) => v.canTow(w))) ? null : `Buy a tractor to pull the ${name}`;
    }
    const { carried } = GOODS[good];
    if (carried === "bulk" && list.some((v) => v instanceof Truck)) return null;
    const [match, name] = CARRIERS[carried];
    const trailers = list.filter((v): v is Implement => match(v) && (cargoOf(v)?.capacityOf(good) ?? 0) + (v instanceof BaleTrailer ? 1 : 0) > 0);
    if (!trailers.length) return `Buy a ${carried === "bulk" ? "grain truck, or a grain trailer," : name} to haul the ${goodName(good)}`;
    return pullerProblem(list, trailers, carried === "pallet" ? (trailers[0] instanceof BoxTrailer ? "box semi-trailer" : "bale trailer") : name);
}

/** What holds a request up, for the player, or null when it is seen to. */
export function requestProblem(world: World, request: GoodsRequest): string | null {
    const { good, to } = request;
    if (request.amount <= 0 || comingTo(world, to, good) > 0) return null;
    const machines = carrierProblem(world, good, wagonFor(to, good));
    if (machines) return machines;
    const stores = sources(world, request);
    if (!stores.length) return `There is no ${goodName(good)} in store`;
    const problems = stores.map((store) => (store instanceof Compartment ? loaderProblem(world, store.building) : null));
    if (!problems.includes(null)) return problems[0]!;
    if (freeDrivers(world) <= 0) return "Waiting for a free worker";
    if (!findCarrier(world, to.position, (cargo) => takes(cargo, good) && serves(cargo, to, good))) return "Waiting for a free vehicle";
    const there = Math.max(...stores.map((store) => store.stockOf(good)));
    const search = new Search(world);
    return findCarrier(world, to.position, (cargo, at) => findLoad(world, [request], cargo, at, search) !== null) ? null : `Waiting for more ${goodName(good)}: there is only ${amountText(good, there)}`;
}

/** What keeps a market's order for a good from being filled, for the player, or null. */
export function sellProblem(world: World, market: Market, good: MarketGood): string | null {
    if (isGrain(good)) return saleProblem(world, market, good);
    if (isBaleGood(good)) return baleSaleProblem(world, market, good);
    const request = sellOrders(world).find((r) => r.to === market && r.good === good);
    return request ? requestProblem(world, request) : null;
}

/** The way out of where a hauler stands: a bay or a dock. On its way home there is nothing in the way. */
function wayOut(job: GoodsJob): Waypoint[] {
    const { vehicle, berth, docked, dock } = job;
    if (berth) {
        job.berth = null;
        return berth.parking.leaveBay(berth.bay, vehicle.length, vehicle.towed);
    }
    if (!docked || !dock) return [];
    const [x, z] = vehicle.toWorld(0, LEAVE);
    return [{ x, z, maxSpeed: 4, why: `Pull away from ${dock.spot}` }];
}

function driveTo(world: World, job: GoodsJob, dock: Destination | LoadingPlace, stage: "fetching" | "delivering", task: string): void {
    backUpTo(world, job.vehicle, wayOut(job), dock);
    Object.assign(job, { stage, dock, docked: false, ready: 0 });
    job.vehicle.task = task;
    if (job.trailer) job.trailer.task = task;
}

/** Send a hauler to a store for a load. */
function fetchLoad(world: World, job: GoodsJob, load: Load): void {
    driveTo(world, job, load.from instanceof Compartment ? placeFor(world, load.from.building) : load.from, "fetching", `Fetching ${goodName(load.good)} from ${load.from.name}`);
    Object.assign(job, load);
}

/** Send a hauler with its load to somewhere that takes it. Returns false when nowhere does. */
function deliver(world: World, job: GoodsJob, wanted: readonly GoodsRequest[]): boolean {
    const to = findPlace(world, wanted, job.cargo, job.vehicle.position, job.to);
    if (!to) return false;
    const { good } = job.cargo;
    driveTo(world, job, to, "delivering", `Taking ${goodName(good)} to ${to.name}`);
    Object.assign(job, { good, to, from: null });
    return true;
}

function goHome(world: World, job: GoodsJob): void {
    const { vehicle, trailer } = job;
    const exit = wayOut(job);
    Object.assign(job, { stage: "returning", to: null, from: null, dock: null, docked: false });
    vehicle.task = "Returning to its space";
    if (trailer) {
        const last = exit[exit.length - 1];
        trailer.task = "Returning to its space";
        return returnImplement(world, { tractor: vehicle as Puller, implement: trailer }, { from: last ? [last.x, last.z] : vehicle.position, exit });
    }
    const home = berthOf(world, vehicle);
    if (!home) return vehicle.drive([]);
    const { parking, bay } = home;
    const back = travel(world, vehicle, exit, parking.apron(bay, vehicle.length), "Reach the front of the bay");
    // The swing into the bay takes the place of the last leg's end.
    back.pop();
    setOff(world, vehicle, [...back, ...parking.enterBay(bay, vehicle.length)]);
}

/** What a hauler does once it is free: its load to where it goes, else the next load, else home. */
function next(world: World, job: GoodsJob, requested: () => readonly GoodsRequest[]): void {
    const wanted = requested();
    if (deliver(world, job, wanted)) return;
    job.to = job.from = null;
    const stays = driverStays(world, job.vehicle) && freeDrivers(world) >= 0;
    const load = stays ? findLoad(world, wanted, job.cargo, job.vehicle.position) : null;
    if (load) fetchLoad(world, job, load);
    else goHome(world, job);
}

/** What haulers of goods are to be loaded with from the floor of a flat grain storage. */
const floorLoads = (world: World): FloorLoad[] =>
    world.resource(GoodsHaul).jobs.flatMap(({ vehicle, trailer, cargo, good, amount, from, dock, stage }) => {
        if (!(from instanceof Compartment)) return [];
        const middle = vehicle instanceof Truck ? -vehicle.length / 2 + (vehicle.space.from + vehicle.space.to) / 2 : 0;
        return [{ vehicle, from, place: stage === "loading" ? (dock as LoadingPlace) : null, at: trailer ? trailer.position : vehicle.toWorld(0, middle), left: Math.min(amount - cargo.amount, cargo.roomFor(good)), put: (liters: number) => cargo.put(good, liters) }];
    });

function advanceJob(world: World, job: GoodsJob, seconds: number, wanted: () => readonly GoodsRequest[], looking: boolean): void {
    const { vehicle, trailer, cargo, good, from, to } = job;
    const { carried } = GOODS[good];
    const handling = HANDLING[carried] * (cargo.use ? WAGON_SPEED : 1);
    const bed = cargo instanceof TippingBed ? cargo : null;
    /** How much of what is left can be handled by now: whole animals and bales only. */
    const portion = (left: number) => {
        const piece = Math.min(PIECE[carried] ?? 0, left);
        if (job.ready < piece) return 0;
        const amount = Math.min(job.ready, left);
        return carried === "livestock" ? Math.floor(amount + 1e-6) : amount;
    };
    switch (job.stage) {
        case "hitching": {
            if (vehicle.moving) return;
            (vehicle as Puller).couple(trailer!);
            job.berth = berthOf(world, trailer!);
            // Things may have changed while it was fetched.
            const still = from && to && standsYet(world, from) && standsYet(world, to) && from.stockOf(good) > 0;
            return still ? fetchLoad(world, job, { good, to, from, amount: job.amount }) : next(world, job, wanted);
        }
        case "fetching":
        case "delivering": {
            // Where it goes was pulled down on the way: find something else to do.
            if (!job.docked && !(stillStands(world, job.dock!) && (!from || standsYet(world, from)))) return next(world, job, wanted);
            reachDock(world, job, vehicle);
            if (vehicle.moving) return;
            const unloading = job.stage === "delivering";
            job.stage = unloading ? "unloading" : "loading";
            vehicle.task = `${unloading ? "Unloading" : "Loading"} at ${job.dock!.name}`;
            if (trailer) trailer.task = vehicle.task;
            return;
        }
        case "loading": {
            // The dregs of something else are swept out.
            if (cargo.good !== good) cargo.take(cargo.amount);
            const left = Math.min(job.amount - cargo.amount, cargo.roomFor(good));
            // Nobody may want it any more: what is loaded by then still goes there.
            const open = from && standsYet(world, from) && (!looking || wanted().some((request) => request.to === to && request.good === good));
            if (from instanceof Compartment) {
                // A loader brings it, see ./loading.
                if (open && left > 1 && from.stockOf(good) + from.lifted > 1 && !noLoaderComes(world, from.building)) return;
                return mayLeave(world, vehicle) ? next(world, job, wanted) : undefined;
            }
            if (!open || left <= 1e-6) return next(world, job, wanted);
            job.ready += handling * seconds;
            const ask = portion(left);
            if (ask <= 0) return;
            // A bale more than was asked for goes along as well, if it fits.
            const got = from instanceof HayShelter ? from.takeOut(good, ask, cargo.roomFor(good)) : from.takeOut(good, ask);
            cargo.put(good, got);
            job.ready -= got;
            if (got <= 0) next(world, job, wanted);
            return;
        }
        case "unloading": {
            const open = cargo.amount > 1e-6 && to !== null && standsYet(world, to) && (!isStore(to) || to.spaceFor(good) > dregsOf(good));
            if (bed) bed.raised = open;
            if (!open) {
                job.stage = "lowering";
                return;
            }
            job.ready = bed ? bed.flow * seconds : job.ready + handling * seconds;
            const ask = portion(cargo.amount);
            if (ask <= 0) return;
            const got = isStore(to) ? to.putIn(good, ask) : ask;
            if (!isStore(to)) deliverTo(to as Market, good as MarketGood, got);
            cargo.take(got);
            job.ready -= got;
            // It is as good as full.
            if (got <= 0) job.stage = "lowering";
            return;
        }
        case "lowering":
            if (bed) bed.raised = false;
            if (bed && bed.tip > 0) return;
            job.to = null;
            return next(world, job, wanted);
        case "returning":
            if (vehicle.moving) return;
            if (!trailer) return parkVehicle(world, vehicle);
            job.stage = "parking";
            return unhitch(world, { tractor: vehicle as Puller, implement: trailer });
        case "parking":
            if (!vehicle.moving) parkVehicle(world, vehicle);
    }
}

/** Move goods along for a stretch of time. */
export function haulGoods(world: World, seconds: number): void {
    const state = world.resource(GoodsHaul);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept, with nothing on.
        state.terrainVersion = terrain.version;
        for (const { vehicle, trailer, cargo } of state.jobs) {
            if (cargo instanceof TippingBed) cargo.reset();
            if (trailer) shelve(world, { tractor: vehicle as Puller, implement: trailer });
            else parkVehicle(world, vehicle);
        }
        for (const vehicle of world.resource(Vehicles).list) {
            const cargo = cargoOf(vehicle);
            if (cargo && !(cargo instanceof TippingBed && isGrain(cargo.good))) cargo.take(cargo.amount);
        }
        state.jobs = [];
    }
    // Looking for work is dear on a large farm, and nobody sees it start half a second later. Whoever is out goes on in every step.
    state.sinceLook += seconds;
    const looking = state.sinceLook >= LOOK_EVERY - 1e-6;
    let known: GoodsRequest[] | null = null;
    /** What is asked for now. */
    const wanted = () => (known ??= requests(world));
    if (looking) {
        state.sinceLook = 0;
        findWork(world, wanted());
    }
    for (const job of state.jobs) advanceJob(world, job, seconds, wanted, looking);
    state.jobs = state.jobs.filter((job) => job.vehicle.task !== null);
}

/** Give those on their way home and those parked something to haul. */
function findWork(world: World, wanted: readonly GoodsRequest[]): void {
    const state = world.resource(GoodsHaul);
    /** Give a parked hauler a job. */
    const start = ({ vehicle, trailer }: Candidate): GoodsJob => {
        const cargo = cargoOf(trailer ?? vehicle)!;
        const job: GoodsJob = { vehicle, trailer, cargo, stage: "returning", berth: null, good: cargo.good, to: null, from: null, amount: 0, dock: null, docked: false, ready: 0 };
        state.jobs.push(job);
        if (trailer) {
            job.stage = "hitching";
            fetchImplement(world, { tractor: vehicle as Puller, implement: trailer }, "Hauling goods");
        } else {
            job.berth = berthOf(world, vehicle);
            vehicle.engaged = true;
        }
        return job;
    };
    // Who is on the way home goes first, with what is on board or for something else.
    for (const job of state.jobs) {
        if (job.stage !== "returning" || !canTurnBack(job.vehicle) || !driverStays(world, job.vehicle)) continue;
        if (deliver(world, job, wanted)) continue;
        const load = freeDrivers(world) >= 0 ? findLoad(world, wanted, job.cargo, job.vehicle.position) : null;
        if (load) fetchLoad(world, job, load);
    }
    let parked = lookParked(world);
    // Goods brought home for want of room go to a store as soon as there is some.
    for (;;) {
        const found = findCarrier(world, [0, 0], (cargo, at) => findPlace(world, wanted, cargo, at) !== null, parked);
        if (!found) break;
        const job = start(found);
        if (job.stage !== "hitching") deliver(world, job, wanted);
        parked = lookParked(world);
    }
    // With nobody to drive or nothing parked that carries goods there is no need to look any further.
    if (!parked.carriers.size) return;
    let search = new Search(world);
    for (const request of wanted)
        for (;;) {
            const { sources } = search.of(request);
            if (sources.length === 0) break;
            const floors = [...new Set(sources.flatMap(({ store, spare }): FlatStorage[] => (store instanceof Compartment && spare > 0 ? [store.building] : [])))];
            const loaders = neededLoaders(world, floors);
            let looked = search;
            const look = (idle: Vehicle[]) => findCarrier(world, request.to.position, (cargo, at) => findLoad(world, [request], cargo, at, looked) !== null, { ...parked, idle });
            let found = look(loaders.length ? parked.idle.filter((v) => !loaders.includes(v)) : parked.idle);
            if (!found && loaders.length) {
                // The tractor that has to load can still haul from the silos.
                looked = new Search(world, false);
                found = look(parked.idle);
            }
            if (!found) break;
            const job = start(found);
            const load = findLoad(world, [request], job.cargo, (found.trailer ?? found.vehicle).position, looked)!;
            if (job.stage === "hitching") Object.assign(job, load);
            else fetchLoad(world, job, load);
            parked = lookParked(world);
            if (!parked.carriers.size) return;
            search = new Search(world);
        }
}

export const GoodsHaulPlugin: Plugin = {
    name: "GoodsHaul",
    // After the others, so that grain and bales have first pick of the machines.
    dependencies: [MarketPlugin, StructuresPlugin, VehiclesPlugin, LoadingPlugin, HaulPlugin, BaleHaulPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(haulGoods);
        world.resource(DockUsers).push(() => world.resource(GoodsHaul).jobs);
        world.resource(Loads).push(floorLoads);
    },
};
