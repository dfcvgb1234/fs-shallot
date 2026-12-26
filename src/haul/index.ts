import type { Plugin, World } from "@dylanebert/shallot";
import { cropStands, Harvest, HarvestPlugin } from "../fields/harvest";
import { type Crop, CROP_TYPES, CROPS, Fields } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Roads, route } from "../roads";
import { avoidBuildings, DREGS, type GrainDock, homeBarn, Market, parkVehicle, Silo, Structures, StructuresPlugin } from "../structures";
import { MarketPlugin, markets } from "../economy/market";
import { Terrain } from "../terrain";
import { type Harvester, type TippingBed, Tractor, Truck, VehicleJobs, Vehicles, type Vehicle, VehiclesPlugin, type Waypoint } from "../vehicles";
import { angleDelta } from "../vehicles/rig";
import { GrainView, syncGrain } from "./view";

/** A combine this full calls for its tank to be emptied where the hauler can pull up without crushing crop. */
const CALL_AT = 0.8;

/** Meters behind the combine where a hauler lines up to pull alongside, and ahead where it is clear of it. */
const LINE_UP = 24;
const PULL_AWAY = 14;
/** Meters straight ahead from a grate before turning off. */
const LEAVE_GRATE = 7;

/** A vehicle that can haul grain: a truck, or a tractor with a tipping trailer. */
type Hauler = Truck | Tractor;

type Stage = "fetching" | "filling" | "collecting" | "loading" | "delivering" | "tipping" | "lowering" | "returning";

/** One hauler's work: from a waiting combine to a silo, or from a silo to a market, and home. */
interface HaulJob {
    vehicle: Hauler;
    bed: TippingBed;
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
    if (vehicle instanceof Truck) return vehicle.bed;
    if (vehicle instanceof Tractor) return vehicle.implement === vehicle.trailer ? (vehicle.trailer?.bed ?? null) : null;
    return null;
}

/** Where the middle of the hauler's bed is, meters ahead of the vehicle's own middle. */
function bedZ(vehicle: Hauler): number {
    if (vehicle instanceof Truck) return -vehicle.length / 2 + (vehicle.space.from + vehicle.space.to) / 2;
    return vehicle.hitch[2] - vehicle.trailer!.drawbar[2];
}

const silos = (world: World) => world.resource(Structures).list.filter((s): s is Silo => s instanceof Silo && s.construction === null);
const distance = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nearest = <T extends { position: Point2 }>(list: readonly T[], to: Point2): T | null =>
    list.reduce<T | null>((best, item) => (!best || distance(item.position, to) < distance(best.position, to) ? item : best), null);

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

/** Parked haulers. */
function idleHaulers(world: World): Hauler[] {
    return world.resource(Vehicles).list.filter((v): v is Hauler => !!v.home && !v.task && bedOf(v) !== null);
}

/** Whether a bed has room for a grain: empty, or with some of the same in it. */
const fits = (bed: TippingBed, crop: Crop) => bed.load <= DREGS || (bed.crop === crop && bed.room > DREGS);

/** Whether some hauler can take a grain now, or will be able to once it is back from what it is doing. */
function canCollect(world: World, crop: Crop): boolean {
    if (idleHaulers(world).some((v) => fits(bedOf(v)!, crop))) return true;
    return world
        .resource(Haul)
        .jobs.some((job) => (job.bed.load > DREGS && openSilos(world, job.bed.crop).length > 0) || (job.stage !== "loading" && fits(job.bed, crop)));
}

/** What is holding up the collection of a grain, for the player, or null. */
export function haulProblem(world: World, crop: Crop): string | null {
    const haulers = world.resource(Vehicles).list.some((v) => v.home && bedOf(v));
    if (!haulers) return "Buy a grain trailer or a truck to collect the grain";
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
    const problem = haulProblem(world, combine.crop);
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

/** The way out of where a vehicle stands: its bay, a silo's grate, or from beside a combine. */
function wayOut(world: World, job: HaulJob): Waypoint[] {
    const { vehicle } = job;
    const barn = homeBarn(world, vehicle);
    if (barn?.contains(...vehicle.position)) return barn.leaveBay(vehicle.home!.bay, vehicle.length, vehicle.towed);
    const [x, z] = vehicle.toWorld(0, job.docked ? LEAVE_GRATE : PULL_AWAY);
    return [{ x, z, maxSpeed: 4, why: job.docked && job.dock ? `Pull away from the ${job.dock.kind}'s grate` : "Pull away from the combine" }];
}

/** Send a hauler to pull up beside a waiting combine, its bed under the unloading auger. */
function collect(world: World, job: HaulJob, combine: Harvester): void {
    const { vehicle } = job;
    const exit = wayOut(world, job);
    const from: Point2 = exit.length ? [exit[0]!.x, exit[0]!.z] : vehicle.position;
    const [side, , along] = combine.spout;
    const stop = along - bedZ(vehicle);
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
    const trip = travel(world, vehicle, wayOut(world, job), silo.apron(vehicle.length, vehicle.towed), `Reach the front of the ${silo.kind}`);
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
        .reduce((sum, job) => sum + (job.stage === "fetching" || job.stage === "filling" ? Math.max(job.amount, job.bed.load) : job.bed.load), 0);
}

/** Liters in a silo that no hauler is coming for. */
function spare(world: World, silo: Silo): number {
    const { jobs } = world.resource(Haul);
    return jobs.reduce((left, job) => left - (job.dock === silo && job.market ? Math.max(0, job.amount - job.bed.load) : 0), silo.grain);
}

/** A load worth hauling with a bed: the market it is for, and the silo it is in. Null if there is none. */
function findSale(world: World, vehicle: Hauler): { market: Market; crop: Crop; silo: Silo; amount: number } | null {
    const bed = bedOf(vehicle)!;
    if (bed.load > DREGS) return null;
    for (const market of markets(world))
        for (const crop of CROPS) {
            const { order } = market.trade[crop];
            const need = order ? order.left - onTheWay(world, market, crop) : 0;
            if (need <= DREGS) continue;
            // The end of an order is worth any trip; otherwise wait until there is half a load.
            const worth = Math.min(need, bed.capacity / 2);
            const silo = nearest(silos(world).filter((s) => s.holds === crop && spare(world, s) >= worth), vehicle.position);
            if (silo) return { market, crop, silo, amount: Math.min(need, bed.room, spare(world, silo)) };
        }
    return null;
}

/** Send a hauler to a silo for a load to sell. Returns false when nothing is to be sold. */
function fetchSale(world: World, job: HaulJob): boolean {
    const sale = findSale(world, job.vehicle);
    if (!sale) return false;
    driveTo(world, job, sale.silo);
    job.market = sale.market;
    job.crop = sale.crop;
    job.amount = sale.amount;
    job.stage = "fetching";
    job.vehicle.task = `Fetching ${CROP_TYPES[sale.crop].grain} from ${sale.silo.name}`;
    return true;
}

/** What keeps a market's order for a grain from being filled, for the player, or null. */
export function saleProblem(world: World, market: Market, crop: Crop): string | null {
    if (!market.trade[crop].order || onTheWay(world, market, crop) > 0) return null;
    if (!world.resource(Vehicles).list.some((v) => v.home && bedOf(v))) return "Buy a truck, or a tractor and trailer, to haul the grain";
    if (!silos(world).length) return "Build a grain silo to sell from";
    if (!silos(world).some((s) => s.holds === crop)) return `There is no ${CROP_TYPES[crop].grain} in the silos`;
    if (!idleHaulers(world).length) return "Waiting for a free truck or trailer";
    return "Waiting for more grain, or an empty truck or trailer";
}

/** Send a hauler back to its bay. */
function goHome(world: World, job: HaulJob): void {
    const { vehicle } = job;
    job.stage = "returning";
    const exit = wayOut(world, job);
    job.combine = job.dock = job.market = null;
    job.docked = false;
    vehicle.task = "Returning to barn";
    const barn = homeBarn(world, vehicle);
    if (!barn || !vehicle.home) return vehicle.drive([]);
    const { bay } = vehicle.home;
    const back = travel(world, vehicle, exit, barn.apron(bay, vehicle.length, vehicle.towed), "Reach the front of the barn");
    // The swing into the bay takes the place of the last leg's end.
    back.pop();
    setOff(world, vehicle, [...back, ...barn.enterBay(bay, vehicle.length, vehicle.towed)]);
}

/** What a hauler does once it is free: its load to where it goes, else the next waiting combine, else a load to sell, else home. */
function next(world: World, job: HaulJob): void {
    const waiting = waitingCombines(world);
    if (job.bed.load > DREGS && deliver(world, job)) return;
    const combine = nearest(waiting.filter((c) => fits(job.bed, c.crop)), job.vehicle.position);
    if (combine) collect(world, job, combine);
    else if (!fetchSale(world, job)) goHome(world, job);
}

/** Combines standing still with grain, and no hauler on its way. */
function waitingCombines(world: World): Harvester[] {
    const served = new Set(world.resource(Haul).jobs.map((job) => job.combine));
    return [...world.resource(Harvest).harvesters.values()]
        .filter((job) => !job.done && job.vehicle.holding && job.vehicle.speed === 0)
        .filter((job) => job.vehicle.grain > DREGS && !served.has(job.vehicle))
        .map((job) => job.vehicle);
}

/** Stop each combine when its tank needs emptying or its field is done, and let it go on when it is empty enough. */
function directCombines(world: World): void {
    const { jobs } = world.resource(Haul);
    for (const { vehicle, crop, workFrom, workTo, done } of world.resource(Harvest).harvesters.values()) {
        if (done) continue;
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
            const ready = clear && idleHaulers(world).some((v) => fits(bedOf(v)!, vehicle.crop));
            if (full >= 1 || ready) vehicle.holding = true;
            continue;
        }
        if (vehicle.speed > 0 || jobs.some((job) => job.combine === vehicle)) continue;
        const finished = vehicle.target >= workTo;
        const mixing = vehicle.grain > DREGS && vehicle.crop !== crop;
        if (vehicle.grain <= DREGS || (finished ? !canCollect(world, vehicle.crop) : full < CALL_AT && !mixing)) vehicle.holding = false;
    }
}

/** Move one job along. */
function advanceJob(world: World, job: HaulJob, seconds: number): void {
    const { vehicle, bed, combine, dock } = job;
    const docks: GrainDock[] = [...silos(world), ...markets(world)];
    switch (job.stage) {
        case "collecting":
        case "loading": {
            if (job.stage === "collecting") {
                if (vehicle.moving) return;
                job.stage = "loading";
                vehicle.task = "Loading grain";
            }
            const harvest = [...world.resource(Harvest).harvesters.values()].find((h) => h.vehicle === combine && !h.done);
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
            parkVehicle(world, vehicle);
    }
}

/** Run grain collection for a stretch of time: combines, haulers, silos and markets. */
export function haulStep(world: World, seconds: number): void {
    const haul = world.resource(Haul);
    const terrain = world.resource(Terrain);
    if (haul.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from the barn.
        haul.terrainVersion = terrain.version;
        for (const job of haul.jobs) {
            job.bed.reset();
            parkVehicle(world, job.vehicle);
        }
        haul.jobs = [];
    }
    for (const dock of [...silos(world), ...markets(world)]) dock.drain(seconds);
    directCombines(world);
    const start = (vehicle: Hauler): HaulJob => {
        const job: HaulJob = { vehicle, bed: bedOf(vehicle)!, stage: "returning", combine: null, dock: null, docked: false, market: null, crop: bedOf(vehicle)!.crop, amount: 0 };
        vehicle.engaged = true;
        haul.jobs.push(job);
        return job;
    };
    for (const combine of waitingCombines(world)) {
        const hauler = nearest(idleHaulers(world).filter((v) => fits(bedOf(v)!, combine.crop)), combine.position);
        if (hauler) collect(world, start(hauler), combine);
    }
    // Grain brought home for want of a silo goes to one as soon as there is one.
    for (const hauler of idleHaulers(world))
        if (bedOf(hauler)!.load > DREGS && openSilos(world, bedOf(hauler)!.crop).length) deliver(world, start(hauler));
    // Whoever is left takes grain to market.
    for (const hauler of idleHaulers(world)) if (findSale(world, hauler)) fetchSale(world, start(hauler));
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
