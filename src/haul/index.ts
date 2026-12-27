import type { Plugin, World } from "@dylanebert/shallot";
import { cropStands, Harvest, HarvestPlugin } from "../fields/harvest";
import { type Crop, CROP_TYPES, CROPS, Fields } from "../fields";
import type { Point2 } from "../fields/geometry";
import type { Berth } from "../fields/field-work";
import { berthOf, canTurnBack, distance, fetchImplement, findRig, isIdle, nearest, returnImplement, shelve, unhitch } from "../hitching";
import { Roads, route } from "../roads";
import { avoidBuildings, DREGS, type GrainDock, Market, parkVehicle, Silo, Structures, StructuresPlugin } from "../structures";
import { MarketPlugin, markets } from "../economy/market";
import { Terrain } from "../terrain";
import { type Harvester, type TippingBed, Tractor, Trailer, Truck, VehicleJobs, Vehicles, type Vehicle, VehiclesPlugin, type Waypoint } from "../vehicles";
import { angleDelta } from "../vehicles/rig";
import { driverStays, freeDrivers, lentDrivers } from "../workers";
import { GrainView, syncGrain } from "./view";

/** A combine this full calls for its tank to be emptied where the hauler can pull up without crushing crop. */
const CALL_AT = 0.8;

/** Meters behind the combine where a hauler lines up to pull alongside, and ahead where it is clear of it. */
const LINE_UP = 24;
const PULL_AWAY = 14;
/** Meters from a combine that is done with its field at which a hauler is out of its way. */
const CLEAR_OF = 25;
/** Meters straight ahead from a grate before turning off. */
const LEAVE_GRATE = 7;

/** What hauls grain: a truck, or a tractor with a tipping trailer. */
type Hauler = Truck | Tractor;

/** "hitching" is a tractor fetching its trailer, and "parking" its own way home after it has brought that back. */
type Stage = "hitching" | "parking" | "fetching" | "filling" | "collecting" | "loading" | "delivering" | "tipping" | "lowering" | "returning";

/** One hauler's work: from a waiting combine to a silo, or from a silo to a market, and home. */
interface HaulJob {
    vehicle: Hauler;
    /** what a tractor pulls */
    trailer: Trailer | null;
    bed: TippingBed;
    /** the bay it is standing in, before it has set off */
    berth: Berth | null;
    stage: Stage;
    /** the combine it is emptying, or on its way to */
    combine: Harvester | null;
    /** the silo or market it is at, or on its way to */
    dock: GrainDock | null;
    /** whether it has the dock's grate, which takes one vehicle at a time */
    docked: boolean;
    /** the market its load is for, and the grain and liters it goes to a silo for */
    market: Market | null;
    crop: Crop;
    amount: number;
}

export const Haul = {
    create: () => ({ jobs: [] as HaulJob[], terrainVersion: -1 }),
};

/** The bed a vehicle hauls grain in, or null. */
export function bedOf(vehicle: Vehicle): TippingBed | null {
    if (vehicle instanceof Truck || vehicle instanceof Trailer) return vehicle.bed;
    if (vehicle instanceof Tractor && vehicle.implement instanceof Trailer) return vehicle.implement.bed;
    return null;
}

/** Where the middle of the hauler's bed is, meters ahead of the vehicle's own middle. */
function bedZ({ vehicle, trailer }: HaulJob): number {
    if (vehicle instanceof Truck) return -vehicle.length / 2 + (vehicle.space.from + vehicle.space.to) / 2;
    return -vehicle.reachTo(trailer!);
}

const silos = (world: World) => world.resource(Structures).list.filter((s): s is Silo => s instanceof Silo && s.construction === null);
/** The silos a grain can go to: with room, and neither holding another grain nor about to be brought some. */
function openSilos(world: World, crop: Crop): Silo[] {
    const { jobs } = world.resource(Haul);
    return silos(world).filter(
        (s) => s.room > DREGS && s.accepts(crop) && !jobs.some((job) => job.dock === s && !job.market && job.bed.load > DREGS && job.bed.crop !== crop),
    );
}

/** The silo to deliver to: the nearest, one nobody is heading for if there is one. One with the grain in it goes before an empty one. */
function pickSilo(world: World, from: Point2, crop: Crop): Silo | null {
    const all = openSilos(world, crop);
    const started = all.filter((s) => s.holds === crop);
    const open = started.length ? started : all;
    const taken = new Set(world.resource(Haul).jobs.map((job) => job.dock));
    return nearest(open.filter((s) => !taken.has(s)), from) ?? nearest(open, from);
}

const isTrailer = (vehicle: Vehicle): vehicle is Trailer => vehicle instanceof Trailer;

/** A truck, or a tractor with the trailer it is to fetch. */
interface Candidate {
    vehicle: Hauler;
    trailer: Trailer | null;
    bed: TippingBed;
}

/** The parked truck, or tractor for a parked trailer, nearest a point whose bed will do. Null when there is nobody of `drivers` to drive it. */
function findHauler(world: World, near: Point2, suits: (bed: TippingBed, at: Point2) => boolean, drivers = freeDrivers(world)): Candidate | null {
    if (drivers <= 0) return null;
    const truck = nearest(
        world.resource(Vehicles).list.filter((v): v is Truck => v instanceof Truck && isIdle(v) && suits(v.bed, v.position)),
        near,
    );
    const rig = findRig(world, near, (v): v is Trailer => isTrailer(v) && suits(v.bed, v.position), undefined, drivers);
    if (rig && (!truck || distance(rig.tractor.position, near) < distance(truck.position, near)))
        return { vehicle: rig.tractor, trailer: rig.implement, bed: rig.implement.bed };
    return truck && { vehicle: truck, trailer: null, bed: truck.bed };
}

/** Which machine is missing to haul grain at all, or null. */
function machineProblem(world: World, purpose: string): string | null {
    const { list } = world.resource(Vehicles);
    if (list.some((v) => v instanceof Truck)) return null;
    const trailers = list.filter(isTrailer);
    if (!trailers.length) return `Buy a truck, or a grain trailer, ${purpose}`;
    return list.some((v) => v instanceof Tractor && trailers.some((t) => v.canTow(t))) ? null : "Buy a tractor to pull the grain trailer";
}

/** Whether a bed has room for a grain: empty, or with some of the same in it. */
const fits = (bed: TippingBed, crop: Crop) => bed.load <= DREGS || (bed.crop === crop && bed.room > DREGS);

/** Whether some hauler can take a grain now, or will be able to once it is back from what it is doing. */
function canCollect(world: World, crop: Crop): boolean {
    if (findHauler(world, [0, 0], (bed) => fits(bed, crop), Infinity)) return true;
    // A parked trailer gets a tractor when one is back from sowing or the like.
    const { list } = world.resource(Vehicles);
    const trailers = list.filter((v): v is Trailer => isTrailer(v) && isIdle(v) && fits(v.bed, crop));
    if (list.some((v) => v instanceof Tractor && trailers.some((t) => v.canTow(t)))) return true;
    return world.resource(Haul).jobs.some((job) => {
        // One at another combine comes back once it can tip that load, though its bed may still be empty.
        const load = job.stage === "loading" && job.combine ? job.combine.crop : job.bed.load > DREGS ? job.bed.crop : null;
        return (load !== null && openSilos(world, load).length > 0) || (job.stage !== "loading" && fits(job.bed, crop));
    });
}

/** What is holding up the collection of a grain, for the player, or null. */
export function haulProblem(world: World, crop: Crop): string | null {
    const machines = machineProblem(world, "to collect the grain");
    if (machines) return machines;
    if (!silos(world).length) return "Build a grain silo to unload the grain at";
    if (openSilos(world, crop).length) return null;
    const { grain } = CROP_TYPES[crop];
    if (!silos(world).some((s) => s.accepts(crop))) return `No silo for ${grain}: each holds one grain, so build another or empty one`;
    if (!silos(world).some((s) => s.accepts(crop) && s.room > DREGS)) return "The grain silo is full: build another";
    return null;
}

/** Why a stopped combine is waiting, for the player. */
export function waitingText(world: World, combine: Harvester): string {
    const job = world.resource(Haul).jobs.find((j) => j.combine === combine);
    if (job?.stage === "loading") return `Emptying the combine's tank into the ${job.vehicle instanceof Truck ? "truck" : "trailer"}…`;
    if (job) return `Combine waiting · ${job.vehicle.model.toLowerCase()} on its way`;
    // Its driver is still out with what emptied it.
    if (combine.grain <= DREGS) return "Combine waiting for its driver";
    const problem = haulProblem(world, combine.crop);
    if (!problem && lentDrivers(world) <= 0) return "Combine waiting for a free worker";
    return problem ? `Combine's tank is full. ${problem}` : "Combine waiting for a free trailer or truck";
}

/** Drive to a point along the roads, first going straight on through `exit`. */
function travel(world: World, vehicle: Vehicle, exit: Waypoint[], to: Point2, arrive?: string): Waypoint[] {
    const last = exit[exit.length - 1];
    const from: Point2 = last ? [last.x, last.z] : vehicle.position;
    return [...exit, ...route(world.resource(Roads).graph, from, to, vehicle.topSpeed, { preferRoads: true, arrive })];
}

/** Set off along a path, round any building in the way. */
function setOff(world: World, vehicle: Vehicle, path: readonly Waypoint[]): void {
    vehicle.drive(avoidBuildings(world.resource(Structures).list, vehicle.position, path));
}

/** The way out of where a hauler stands: a bay, a silo's grate, or from beside a combine. On its way home there is nothing in the way. */
function wayOut(job: HaulJob): Waypoint[] {
    const { vehicle, berth } = job;
    if (berth) {
        job.berth = null;
        return berth.parking.leaveBay(berth.bay, vehicle.length, vehicle.towed);
    }
    if (job.stage === "returning") return [];
    const [x, z] = vehicle.toWorld(0, job.docked ? LEAVE_GRATE : PULL_AWAY);
    return [{ x, z, maxSpeed: 4, why: job.docked && job.dock ? `Pull away from the ${job.dock.kind}'s grate` : "Pull away from the combine" }];
}

/** Send a hauler to pull up beside a waiting combine, its bed under the unloading auger. */
function collect(world: World, job: HaulJob, combine: Harvester): void {
    const { vehicle } = job;
    const exit = wayOut(job);
    const from: Point2 = exit.length ? [exit[0]!.x, exit[0]!.z] : vehicle.position;
    const [side, , along] = combine.spout;
    const stop = along - bedZ(job);
    const lineUp = combine.toWorld(side, stop - LINE_UP);
    const path = travel(world, vehicle, exit, lineUp, "Line up behind the combine's unloading auger");
    // Coming from ahead of the combine or from its other side, go round the back of it.
    const before = path[path.length - 2] ?? { x: from[0], z: from[1] };
    const dx = before.x - combine.position[0];
    const dz = before.z - combine.position[1];
    const [sin, cos] = [Math.sin(combine.shownHeading), Math.cos(combine.shownHeading)];
    const across = dx * cos - dz * sin;
    if (dx * sin + dz * cos > stop - LINE_UP) {
        const pass = across < 0 ? -12 : 16;
        const [x, z] = combine.toWorld(pass, stop - LINE_UP + 6);
        path.splice(-1, 0, { x, z, maxSpeed: path[path.length - 1]!.maxSpeed, why: "Go round the back of the combine" });
        // Swing wide, so it comes back to the line pointing along it.
        const [bx, bz] = combine.toWorld((pass + side) / 2, stop - LINE_UP - 8);
        path.splice(-1, 0, { x: bx, z: bz, maxSpeed: 4, why: "Swing wide to line up" });
    }
    const [x, z] = combine.toWorld(side, stop);
    setOff(world, vehicle, [...path, { x, z, maxSpeed: 4, why: "Stop under the unloading auger" }]);
    job.stage = "collecting";
    job.combine = combine;
    job.dock = job.market = null;
    job.docked = false;
    vehicle.task = "Collecting grain";
}

/** Send a hauler with its load to the market it is for, or to a silo. Returns false when no silo has room. */
function deliver(world: World, job: HaulJob): boolean {
    const market = job.market && markets(world).includes(job.market) ? job.market : null;
    const dock = market ?? pickSilo(world, job.vehicle.position, job.bed.crop);
    if (!dock) return false;
    job.market = market;
    driveTo(world, job, dock);
    job.stage = "delivering";
    job.vehicle.task = `Taking grain to ${dock.name}`;
    return true;
}

/** Send a hauler to back up to a silo's or market's grate. */
function driveTo(world: World, job: HaulJob, silo: GrainDock): void {
    const { vehicle } = job;
    const trip = travel(world, vehicle, wayOut(job), silo.apron(vehicle.length, vehicle.towed), `Reach the front of the ${silo.kind}`);
    trip.pop();
    const last = trip[trip.length - 1];
    const dock = silo.dock(last ? [last.x, last.z] : vehicle.position, vehicle.length, vehicle.towed);
    setOff(world, vehicle, [...trip, ...dock]);
    // Wait to one side in front of it until its grate is free: before the last forward run and reverse.
    vehicle.stopAt = vehicle.path.findIndex((point) => point.reverse) - (vehicle.towed ? 2 : 1);
    job.dock = silo;
    job.docked = false;
    job.combine = null;
}

/** Liters of a market's order for a grain that are on their way to it. */
export function onTheWay(world: World, market: Market, crop: Crop): number {
    return world
        .resource(Haul)
        .jobs.filter((job) => job.market === market && job.crop === crop)
        .reduce((sum, job) => sum + (job.stage === "hitching" || job.stage === "fetching" || job.stage === "filling" ? Math.max(job.amount, job.bed.load) : job.bed.load), 0);
}

/** Liters in a silo that no hauler is coming for. */
function spare(world: World, silo: Silo): number {
    const { jobs } = world.resource(Haul);
    return jobs.reduce((left, job) => left - (job.dock === silo && job.market ? Math.max(0, job.amount - job.bed.load) : 0), silo.grain);
}

/** A load to sell: the market it is for, and the silo it is in. */
interface Sale {
    market: Market;
    crop: Crop;
    silo: Silo;
    amount: number;
}

/** A load worth hauling with a bed from where it is, or null. */
function findSale(world: World, bed: TippingBed, from: Point2): Sale | null {
    if (bed.load > DREGS) return null;
    for (const market of markets(world))
        for (const crop of CROPS) {
            const { order } = market.trade[crop];
            const need = order ? order.left - onTheWay(world, market, crop) : 0;
            if (need <= DREGS) continue;
            // The end of an order is worth any trip; otherwise wait until there is half a load.
            const worth = Math.min(need, bed.capacity / 2);
            const silo = nearest(silos(world).filter((s) => s.holds === crop && spare(world, s) >= worth), from);
            if (silo) return { market, crop, silo, amount: Math.min(need, bed.room, spare(world, silo)) };
        }
    return null;
}

/** Send a hauler to a silo for a load to sell. Returns false when nothing is to be sold. */
function fetchSale(world: World, job: HaulJob, sale = findSale(world, job.bed, job.vehicle.position)): boolean {
    if (!sale) return false;
    driveTo(world, job, sale.silo);
    claim(job, sale);
    job.stage = "fetching";
    job.vehicle.task = `Fetching ${CROP_TYPES[sale.crop].grain} from ${sale.silo.name}`;
    return true;
}

/** Keep a load for a hauler, so that no other comes for it. */
function claim(job: HaulJob, { market, crop, silo, amount }: Sale): void {
    Object.assign(job, { market, crop, amount, dock: silo });
}

/** What keeps a market's order for a grain from being filled, for the player, or null. */
export function saleProblem(world: World, market: Market, crop: Crop): string | null {
    if (!market.trade[crop].order || onTheWay(world, market, crop) > 0) return null;
    const machines = machineProblem(world, "to haul the grain");
    if (machines) return machines;
    if (!silos(world).length) return "Build a grain silo to sell from";
    if (!silos(world).some((s) => s.holds === crop)) return `There is no ${CROP_TYPES[crop].grain} in the silos`;
    if (freeDrivers(world) <= 0) return "Waiting for a free worker";
    if (!findHauler(world, market.position, () => true)) return "Waiting for a free truck or trailer";
    return "Waiting for more grain, or an empty truck or trailer";
}

/** Send a hauler back to its bay, or a tractor to its trailer's. */
function goHome(world: World, job: HaulJob): void {
    const { vehicle, trailer } = job;
    const exit = wayOut(job);
    job.stage = "returning";
    job.combine = job.dock = job.market = null;
    job.docked = false;
    if (vehicle instanceof Tractor) {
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

/** What a tractor does with the trailer it has just hitched: what it was sent out for, if that still wants doing. */
function setOut(world: World, job: HaulJob): void {
    const { combine, market, crop } = job;
    const silo = job.dock as Silo | null;
    job.combine = job.dock = job.market = null;
    if (combine && waitingCombines(world).includes(combine)) return collect(world, job, combine);
    if (market?.trade[crop].order && silo && silos(world).includes(silo) && silo.holds === crop) {
        fetchSale(world, job, { market, crop, silo, amount: job.amount });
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
    const combine = stays ? nearest(waiting.filter((c) => fits(job.bed, c.crop)), job.vehicle.position) : null;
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

/** Stop each combine when its tank needs emptying or its field is done, and let it go on when it is empty enough. */
function directCombines(world: World): void {
    const { jobs } = world.resource(Haul);
    for (const { vehicle, crop, workFrom, workTo, done, stage } of world.resource(Harvest).jobs) {
        if (done || stage !== "working") continue;
        const full = vehicle.grain / vehicle.grainTankCapacity;
        if (!vehicle.holding) {
            // Empty the tank before leaving the field.
            // And before cutting anything, if there is still another grain in it.
            const other = vehicle.grain > DREGS && vehicle.crop !== crop;
            if (other && vehicle.target < workFrom) vehicle.stopAt = workFrom;
            else if (vehicle.target < workTo) vehicle.stopAt = workTo;
            // Straight along its lane, so a hauler can pull up beside it.
            const straight = Math.abs(angleDelta(vehicle.shownHeading, vehicle.heading)) < 0.02;
            if (!vehicle.working || !straight || full < CALL_AT) continue;
            const [side, , along] = vehicle.spout;
            const clear = [-12, -4, 4].every((z) => !cropStands(world, ...vehicle.toWorld(side, along + z)));
            const ready = clear && findHauler(world, vehicle.position, (bed) => fits(bed, vehicle.crop)) !== null;
            if (full >= 1 || ready) vehicle.holding = true;
            continue;
        }
        if (vehicle.speed > 0 || jobs.some((job) => job.combine === vehicle)) continue;
        const finished = vehicle.target >= workTo;
        const mixing = vehicle.grain > DREGS && vehicle.crop !== crop;
        // It may turn any way from here: let a hauler beside it get clear first.
        const beside = ({ vehicle: hauler }: HaulJob) => hauler.moving && Math.hypot(hauler.position[0] - vehicle.position[0], hauler.position[1] - vehicle.position[1]) < CLEAR_OF;
        if (finished && jobs.some(beside)) continue;
        // Its driver may be out with what emptied it.
        if (lentDrivers(world) <= 0) continue;
        if (vehicle.grain <= DREGS || (finished ? !canCollect(world, vehicle.crop) : full < CALL_AT && !mixing)) vehicle.holding = false;
    }
}

/** Move one job along. */
function advanceJob(world: World, job: HaulJob, seconds: number): void {
    const { vehicle, bed, combine, dock } = job;
    const docks: GrainDock[] = [...silos(world), ...markets(world)];
    switch (job.stage) {
        case "hitching": {
            if (vehicle.moving) return;
            const { trailer } = job;
            (vehicle as Tractor).couple(trailer!);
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
            if (ready && combine.grain > 0 && fits(bed, combine.crop) && bed.room > 0) {
                combine.unloading = true;
                if (combine.augerOut < 1) return;
                const amount = Math.min(combine.unloadRate * seconds, combine.grain, bed.room);
                combine.grain -= amount;
                bed.load += amount;
                job.crop = bed.crop = combine.crop;
                return;
            }
            if (combine) combine.unloading = false;
            job.combine = null;
            return next(world, job);
        }
        case "fetching":
        case "delivering": {
            // Its silo or market was pulled down on the way: find something else to do.
            if (!docks.includes(dock!) && !job.docked) return next(world, job);
            const free = !world.resource(Haul).jobs.some((other) => other !== job && other.docked && other.dock === dock);
            const near = vehicle.stopAt === null || vehicle.target >= vehicle.stopAt - 1;
            if (!job.docked && free && near) {
                job.docked = true;
                vehicle.stopAt = null;
                vehicle.holding = false;
            }
            if (vehicle.moving) return;
            const tipping = job.stage === "delivering";
            job.stage = tipping ? "tipping" : "filling";
            vehicle.task = `${tipping ? "Tipping" : "Loading"} at ${dock!.name}`;
            return;
        }
        case "filling": {
            // The order may have been stopped since it set out: what is loaded by then is sold.
            const silo = docks.includes(dock!) && job.market?.trade[job.crop].order && (dock as Silo).holds === job.crop ? (dock as Silo) : null;
            const amount = silo ? Math.min(silo.loadRate * seconds, silo.grain, job.amount - bed.load) : 0;
            if (amount <= 1e-6) return next(world, job);
            silo!.grain -= amount;
            bed.load += amount;
            bed.crop = job.crop;
            return;
        }
        case "tipping": {
            const open = docks.includes(dock!) && dock!.accepts(bed.crop);
            // Another grain is still running off the grate.
            if (open && bed.tip === 0 && !dock!.clearFor(bed.crop)) return;
            bed.raised = open && bed.load > 0 && dock!.room > 0;
            if (!bed.raised) {
                job.stage = "lowering";
                return;
            }
            const amount = Math.min(bed.flow * seconds, bed.load, dock!.room);
            bed.load -= amount;
            if (amount > 0) dock!.receive(amount, bed.crop);
            // An order that is filled is done with.
            const trade = dock instanceof Market ? dock.trade[bed.crop] : null;
            if (trade?.order) {
                trade.order.left -= amount;
                if (trade.order.left <= DREGS) trade.order = null;
            }
            return;
        }
        case "lowering":
            bed.raised = false;
            if (bed.tip > 0) return;
            return next(world, job);
        case "returning":
            if (vehicle.moving) return;
            if (!(vehicle instanceof Tractor)) return parkVehicle(world, vehicle);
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
            if (job.vehicle instanceof Tractor) shelve(world, { tractor: job.vehicle, implement: job.trailer! });
            else parkVehicle(world, job.vehicle);
        }
        haul.jobs = [];
    }
    for (const dock of [...silos(world), ...markets(world)]) dock.drain(seconds);
    directCombines(world);
    /** Give a parked hauler a job. A tractor fetches its trailer first, while `job` keeps what it is for. */
    const start = ({ vehicle, trailer, bed }: Candidate): HaulJob => {
        const job: HaulJob = { vehicle, trailer, bed, berth: null, stage: "returning", combine: null, dock: null, docked: false, market: null, crop: bed.crop, amount: 0 };
        haul.jobs.push(job);
        if (vehicle instanceof Tractor) {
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
    for (const combine of waitingCombines(world)) {
        const suits = (bed: TippingBed) => fits(bed, combine.crop);
        const returning = passing(suits);
        const near = nearest(returning.map((job) => job.vehicle), combine.position);
        const found = findHauler(world, combine.position, suits, lentDrivers(world));
        const turnsBack = near && (!found || distance(near.position, combine.position) <= distance(found.vehicle.position, combine.position));
        const job = turnsBack ? returning.find((j) => j.vehicle === near)! : found && start(found);
        if (!job) continue;
        if (job.stage === "hitching") job.combine = combine;
        else collect(world, job, combine);
    }
    // Grain brought home for want of a silo goes to one as soon as there is one.
    const full = (bed: TippingBed) => bed.load > DREGS && openSilos(world, bed.crop).length > 0;
    for (const job of passing(full)) deliver(world, job);
    for (let found = findHauler(world, [0, 0], full); found; found = findHauler(world, [0, 0], full)) {
        const job = start(found);
        if (job.stage !== "hitching") deliver(world, job);
    }
    // Whoever is left takes grain to market.
    if (freeDrivers(world) >= 0) for (const job of passing((bed) => bed.load <= DREGS)) fetchSale(world, job);
    for (const market of markets(world))
        for (;;) {
            const found = findHauler(world, market.position, (bed, at) => findSale(world, bed, at) !== null);
            if (!found) break;
            const sale = findSale(world, found.bed, (found.trailer ?? found.vehicle).position)!;
            const job = start(found);
            if (job.stage === "hitching") claim(job, sale);
            else fetchSale(world, job, sale);
        }
    for (const job of haul.jobs) advanceJob(world, job, seconds);
    haul.jobs = haul.jobs.filter((job) => job.vehicle.task !== null);
}

export const HaulPlugin: Plugin = {
    name: "Haul",
    dependencies: [HarvestPlugin, MarketPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(haulStep);
        world.resource(GrainView).warm(world);
    },
    systems: [{ name: "Haul/Grain", update: syncGrain }],
};
