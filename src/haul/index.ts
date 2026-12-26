import type { Plugin, World } from "@dylanebert/shallot";
import { cropStands, Harvest, HarvestPlugin } from "../fields/harvest";
import { Fields } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Roads, route } from "../roads";
import { avoidBuildings, homeBarn, parkVehicle, Silo, Structures, StructuresPlugin } from "../structures";
import { Terrain } from "../terrain";
import { type Harvester, type TippingBed, Tractor, Truck, VehicleJobs, Vehicles, type Vehicle, VehiclesPlugin, type Waypoint } from "../vehicles";
import { angleDelta } from "../vehicles/rig";
import { GrainView, syncGrain } from "./view";

/** A combine this full calls for its tank to be emptied where the hauler can pull up without crushing crop. */
const CALL_AT = 0.8;
/** Liters not worth a trip. */
const DREGS = 1;
/** Meters behind the combine where a hauler lines up to pull alongside, and ahead where it is clear of it. */
const LINE_UP = 24;
const PULL_AWAY = 14;
/** Meters straight ahead from a silo's grate before turning off. */
const LEAVE_GRATE = 7;

/** A vehicle that can haul grain: a truck, or a tractor with a tipping trailer. */
type Hauler = Truck | Tractor;

type Stage = "collecting" | "loading" | "delivering" | "tipping" | "lowering" | "returning";

/** One hauler's work: to a waiting combine, to a silo, and home. */
interface HaulJob {
    vehicle: Hauler;
    bed: TippingBed;
    stage: Stage;
    /** the combine it is emptying, or on its way to */
    combine: Harvester | null;
    silo: Silo | null;
    /** whether it has the silo's grate, which takes one vehicle at a time */
    docked: boolean;
}

export const Haul = {
    create: () => ({ jobs: [] as HaulJob[], terrainVersion: -1 }),
};

/** The bed a vehicle hauls grain in, or null. */
export function bedOf(vehicle: Vehicle): TippingBed | null {
    if (vehicle instanceof Truck) return vehicle.bed;
    if (vehicle instanceof Tractor) return vehicle.trailer?.bed ?? null;
    return null;
}

/** Where the middle of the hauler's bed is, meters ahead of the vehicle's own middle. */
function bedZ(vehicle: Hauler): number {
    if (vehicle instanceof Truck) return -vehicle.length / 2 + (vehicle.space.from + vehicle.space.to) / 2;
    return vehicle.hitch[2] - vehicle.trailer!.drawbar[2];
}

const silos = (world: World) => world.resource(Structures).list.filter((s): s is Silo => s instanceof Silo);
const distance = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const nearest = <T extends { position: Point2 }>(list: readonly T[], to: Point2): T | null =>
    list.reduce<T | null>((best, item) => (!best || distance(item.position, to) < distance(best.position, to) ? item : best), null);

/** The silo to deliver to: the nearest with room, one nobody is heading for if there is one. */
function pickSilo(world: World, from: Point2): Silo | null {
    const open = silos(world).filter((s) => s.room > DREGS);
    const taken = new Set(world.resource(Haul).jobs.map((job) => job.silo));
    return nearest(open.filter((s) => !taken.has(s)), from) ?? nearest(open, from);
}

/** Parked haulers. */
function idleHaulers(world: World): Hauler[] {
    return world.resource(Vehicles).list.filter((v): v is Hauler => !!v.home && !v.task && bedOf(v) !== null);
}

/** Whether some hauler can take grain now, or will be able to once it is back from what it is doing. */
function canCollect(world: World): boolean {
    if (idleHaulers(world).some((v) => bedOf(v)!.room > DREGS)) return true;
    const room = silos(world).some((s) => s.room > DREGS);
    return world.resource(Haul).jobs.some((job) => room || (job.stage !== "loading" && job.bed.room > DREGS));
}

/** What is holding up grain collection, for the player, or null. */
export function haulProblem(world: World): string | null {
    const haulers = world.resource(Vehicles).list.some((v) => v.home && bedOf(v));
    if (!haulers) return "Buy a grain trailer or a truck to collect the grain";
    if (!silos(world).length) return "Build a grain silo to unload the grain at";
    if (!silos(world).some((s) => s.room > DREGS)) return "The grain silo is full: build another";
    return null;
}

/** Why a stopped combine is waiting, for the player. */
export function waitingText(world: World, combine: Harvester): string {
    const job = world.resource(Haul).jobs.find((j) => j.combine === combine);
    if (job?.stage === "loading") return `Emptying the combine's tank into the ${job.vehicle instanceof Truck ? "truck" : "trailer"}…`;
    if (job) return `Combine waiting · ${job.vehicle.model.toLowerCase()} on its way`;
    const problem = haulProblem(world);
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
    return [{ x, z, maxSpeed: 4, why: job.docked ? "Pull away from the silo's grate" : "Pull away from the combine" }];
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
    job.silo = null;
    job.docked = false;
    vehicle.task = "Collecting grain";
}

/** Send a hauler to a silo with its load. Returns false when none has room. */
function deliver(world: World, job: HaulJob): boolean {
    const { vehicle } = job;
    const silo = pickSilo(world, vehicle.position);
    if (!silo) return false;
    const trip = travel(world, vehicle, wayOut(world, job), silo.apron(vehicle.length, vehicle.towed));
    trip.pop();
    const last = trip[trip.length - 1];
    const dock = silo.dock(last ? [last.x, last.z] : vehicle.position, vehicle.length, vehicle.towed);
    setOff(world, vehicle, [...trip, ...dock]);
    // Wait to one side in front of the silo until its grate is free: before the last forward run and reverse.
    vehicle.stopAt = vehicle.path.findIndex((point) => point.reverse) - (vehicle.towed ? 2 : 1);
    job.stage = "delivering";
    job.silo = silo;
    job.docked = false;
    job.combine = null;
    vehicle.task = `Taking grain to ${silo.name}`;
    return true;
}

/** Send a hauler back to its bay. */
function goHome(world: World, job: HaulJob): void {
    const { vehicle } = job;
    job.stage = "returning";
    const exit = wayOut(world, job);
    job.combine = job.silo = null;
    job.docked = false;
    vehicle.task = "Returning to barn";
    const barn = homeBarn(world, vehicle);
    if (!barn || !vehicle.home) return vehicle.drive([]);
    const { bay } = vehicle.home;
    const back = travel(world, vehicle, exit, barn.apron(bay, vehicle.length, vehicle.towed));
    // The swing into the bay takes the place of the last leg's end.
    back.pop();
    setOff(world, vehicle, [...back, ...barn.enterBay(bay, vehicle.length, vehicle.towed)]);
}

/** What a hauler does once it is free: the next waiting combine, else its load to a silo, else home. */
function next(world: World, job: HaulJob): void {
    const waiting = waitingCombines(world);
    if (job.bed.load > DREGS && deliver(world, job)) return;
    const combine = job.bed.room > DREGS ? nearest(waiting, job.vehicle.position) : null;
    if (combine) collect(world, job, combine);
    else goHome(world, job);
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
    for (const { vehicle, workTo, done } of world.resource(Harvest).harvesters.values()) {
        if (done) continue;
        const full = vehicle.grain / vehicle.grainTankCapacity;
        if (!vehicle.holding) {
            // Empty the tank before leaving the field.
            if (vehicle.target < workTo) vehicle.stopAt = workTo;
            // Straight along its lane, so a hauler can pull up beside it.
            const straight = Math.abs(angleDelta(vehicle.shownHeading, vehicle.heading)) < 0.02;
            if (!vehicle.working || !straight || full < CALL_AT) continue;
            const [side, , along] = vehicle.spout;
            const clear = [-12, -4, 4].every((z) => !cropStands(world, ...vehicle.toWorld(side, along + z)));
            const ready = clear && idleHaulers(world).some((v) => bedOf(v)!.room > DREGS);
            if (full >= 1 || ready) vehicle.holding = true;
            continue;
        }
        if (vehicle.speed > 0 || jobs.some((job) => job.combine === vehicle)) continue;
        const finished = vehicle.target >= workTo;
        if (vehicle.grain <= DREGS || (finished ? !canCollect(world) : full < CALL_AT)) vehicle.holding = false;
    }
}

/** Move one job along. */
function advanceJob(world: World, job: HaulJob, seconds: number): void {
    const { vehicle, bed, combine, silo } = job;
    const silosNow = silos(world);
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
            if (ready && combine.grain > 0 && bed.room > 0) {
                combine.unloading = true;
                if (combine.augerOut < 1) return;
                const amount = Math.min(combine.unloadRate * seconds, combine.grain, bed.room);
                combine.grain -= amount;
                bed.load += amount;
                return;
            }
            if (combine) combine.unloading = false;
            job.combine = null;
            return next(world, job);
        }
        case "delivering": {
            const free = !world.resource(Haul).jobs.some((other) => other !== job && other.docked && other.silo === silo);
            const near = vehicle.stopAt === null || vehicle.target >= vehicle.stopAt - 1;
            if (!job.docked && free && near) {
                job.docked = true;
                vehicle.stopAt = null;
                vehicle.holding = false;
            }
            if (vehicle.moving) {
                // Its silo was pulled down while it queued: find another.
                if (vehicle.holding && !silosNow.includes(silo!)) next(world, job);
                return;
            }
            job.stage = "tipping";
            vehicle.task = `Tipping at ${silo!.name}`;
            return;
        }
        case "tipping": {
            const open = silosNow.includes(silo!);
            bed.raised = open && bed.load > 0 && silo!.room > 0;
            if (!bed.raised) {
                job.stage = "lowering";
                return;
            }
            const amount = Math.min(bed.flow * seconds, bed.load, silo!.room);
            bed.load -= amount;
            silo!.heap += amount;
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

/** Run grain collection for a stretch of time: combines, haulers and silos. */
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
    for (const silo of silos(world)) silo.drain(seconds);
    directCombines(world);
    const start = (vehicle: Hauler): HaulJob => {
        const job: HaulJob = { vehicle, bed: bedOf(vehicle)!, stage: "returning", combine: null, silo: null, docked: false };
        vehicle.engaged = true;
        haul.jobs.push(job);
        return job;
    };
    for (const combine of waitingCombines(world)) {
        const hauler = nearest(idleHaulers(world).filter((v) => bedOf(v)!.room > DREGS), combine.position);
        if (hauler) collect(world, start(hauler), combine);
    }
    // Grain brought home for want of a silo goes to one as soon as there is one.
    for (const hauler of idleHaulers(world))
        if (bedOf(hauler)!.load > DREGS && silos(world).some((s) => s.room > DREGS)) deliver(world, start(hauler));
    for (const job of haul.jobs) advanceJob(world, job, seconds);
    haul.jobs = haul.jobs.filter((job) => job.vehicle.task !== null);
}

export const HaulPlugin: Plugin = {
    name: "Haul",
    dependencies: [HarvestPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(haulStep);
        world.resource(GrainView).warm(world);
    },
    systems: [{ name: "Haul/Grain", update: syncGrain }],
};
