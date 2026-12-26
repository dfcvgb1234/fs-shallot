import type { Plugin, World } from "@dylanebert/shallot";
import { today } from "../economy/clock";
import { canAfford, formatMoney, spend } from "../economy/money";
import { Intake } from "../planning/intake";
import { homeBarn, idleVehicle, parkVehicle, StructuresPlugin } from "../structures";
import { CROP, FIELD_ID, Terrain } from "../terrain";
import { Drill, Tractor, VehicleJobs, Vehicles, VehiclesPlugin } from "../vehicles";
import { type Crop, CROP_TYPES, Fields, FieldsPlugin, plant, polygonArea, soilYield, sowable, sowing, sowMonths, standingRipe, statsFor } from ".";
import { cropGrows } from "./cover";
import { type Berth, type Cutter, type FieldTrip, markSwath, planFieldTrip, wayHome } from "./field-work";
import { center, type Point2 } from "./geometry";
import { harvestStatus } from "./harvest";

/** Meters along the ground a drill's coulters sow at once. */
const COULTERS = 1;

/**
 * A tractor sowing one field. It leaves its own trailer in its bay, fetches the drill from the bay that is kept
 * in, sows the field in lanes, puts the drill back and backs up to its trailer again.
 */
interface SowJob {
    tractor: Tractor;
    drill: Drill;
    field: number;
    /** Field.sown when it was sent out */
    sown: number;
    stage: "fetching" | "working" | "returning";
    trip: FieldTrip | null;
    /** meters of field work done */
    worked: number;
    /** the lane it is in, and how far along it is sown */
    lane: number;
    along: number;
}

export const Sowing = { create: () => ({ jobs: [] as SowJob[], terrainVersion: -1 }) };

export type SowStatus = { state: "none" } | { state: "fetching" | "travelling" | "sowing" | "returning"; progress: number };

/** What the tractor sent to sow a field is doing. */
export function sowStatus(world: World, id: number): SowStatus {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const job = world.resource(Sowing).jobs.find((j) => j.field === id && j.sown === field?.sown);
    if (!job) return { state: "none" };
    if (job.stage === "fetching") return { state: "fetching", progress: 0 };
    if (job.stage === "returning" || !job.trip || job.tractor.target >= job.trip.workTo) return { state: "returning", progress: 1 };
    const progress = Math.min(1, job.worked / Math.max(1, job.trip.total));
    return { state: job.tractor.target < job.trip.workFrom ? "travelling" : "sowing", progress };
}

/** Whether some of a field has still to be sown. */
export function beingSown(world: World, id: number): boolean {
    const { state } = sowStatus(world, id);
    return state !== "none" && state !== "returning";
}

/** Euros of seed for a field. */
export function seedCost(world: World, id: number, crop: Crop): number {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || world.resource(Intake).sandbox) return 0;
    return Math.round(polygonArea(field.points) * CROP_TYPES[crop].seed);
}

/** Liters a square meter of a field gives of a crop. */
export function expectedYield(world: World, id: number, crop: Crop): number {
    const stats = statsFor(world, id);
    const { yield: best, soil } = CROP_TYPES[crop];
    return best * soilYield(stats?.suitability[soil] ?? 0, stats?.soil?.fertility ?? 0);
}

/** The parked tractor to sow with: one without a trailer to leave behind if there is one, else the nearest. */
function idleTractor(world: World, near: Point2): Tractor | null {
    const far = (v: Tractor) => (v.trailer ? 1e6 : 0) + Math.hypot(v.position[0] - near[0], v.position[1] - near[1]);
    return world
        .resource(Vehicles)
        .list.filter((v): v is Tractor => v instanceof Tractor && !!v.home && !v.task)
        .reduce<Tractor | null>((best, v) => (!best || far(v) < far(best) ? v : best), null);
}

/** What keeps a field from being sown with anything now, or null. */
export function fieldBusy(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field) return "No such field";
    if (beingSown(world, id)) return "Already being sown";
    if (!field.crop) return null;
    const { state } = harvestStatus(world, id);
    return state === "done" || state === "returning" ? null : `Already growing ${CROP_TYPES[field.crop].grain}`;
}

/** Why a field can't be sown with a crop now, or null. */
export function sowProblem(world: World, id: number, crop: Crop): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const busy = fieldBusy(world, id);
    if (!field || busy) return busy;
    // The sandbox can do without machines (see startSowing), money and the calendar.
    if (world.resource(Intake).sandbox) return null;
    if (!sowable(crop, today(world))) return `Sow in ${sowMonths(crop)}`;
    const { list } = world.resource(Vehicles);
    if (!list.some((v) => v instanceof Drill)) return "Buy a seed drill in a vehicle barn";
    if (!list.some((v) => v instanceof Tractor)) return "Buy a tractor to pull the seed drill";
    const middle = center(field.points);
    if (!idleVehicle(world, "drill", middle)) return "The seed drill is out working";
    if (!idleTractor(world, middle)) return "Every tractor is out working";
    const cost = seedCost(world, id, crop);
    return canAfford(world, cost) ? null : `You can't afford the seed: it costs ${formatMoney(cost)}`;
}

/** Pay for the seed and send a tractor to sow a field. In the sandbox, without a drill, the crop is simply there. */
export function startSowing(world: World, id: number, crop: Crop): boolean {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || sowProblem(world, id, crop) || !spend(world, seedCost(world, id, crop))) return false;
    const { sandbox } = world.resource(Intake);
    const now = today(world);
    const liters = expectedYield(world, id, crop);
    const middle = center(field.points);
    const drill = idleVehicle(world, "drill", middle)?.vehicle as Drill | undefined;
    const tractor = idleTractor(world, middle);
    if (!drill || !tractor) {
        plant(world, id, crop, { ...standingRipe(crop, now), yield: liters });
        return true;
    }
    plant(world, id, crop, sandbox ? { ...standingRipe(crop, now), yield: liters, drilled: true } : sowing(crop, now, liters));
    const job: SowJob = { tractor, drill, field: id, sown: field.sown, stage: "fetching", trip: null, worked: 0, lane: -1, along: 0 };
    world.resource(Sowing).jobs.push(job);
    tractor.engaged = drill.engaged = true;
    tractor.task = "Fetching the seed drill";
    drill.task = `Sowing ${field.name}`;
    // Its own trailer waits in the bay.
    const { towed } = tractor;
    tractor.uncouple();
    const { barn, bay } = berthOf(world, tractor)!;
    const out = barn.leaveBay(bay, tractor.length, towed);
    const [last] = out;
    tractor.drive([...out, ...wayHome(world, tractor, [last!.x, last!.z], berthOf(world, drill, tractor)!)]);
    return true;
}

/** Where a vehicle is kept; for a drill, where a tractor stands to couple it there. */
function berthOf(world: World, vehicle: Tractor | Drill, tractor?: Tractor): Berth | null {
    const barn = homeBarn(world, vehicle);
    if (!barn || !vehicle.home) return null;
    const forward = vehicle instanceof Tractor ? (vehicle.trailer ? vehicle.towedWith(vehicle.trailer) / 2 : 0) : tractor!.reachTo(vehicle);
    return { barn, bay: vehicle.home.bay, forward };
}

/** Put a machine in its bay at once. */
function shelve(world: World, job: SowJob): void {
    const { tractor, drill } = job;
    tractor.uncouple();
    if (tractor.trailer) tractor.couple(tractor.trailer);
    parkVehicle(world, tractor);
    parkVehicle(world, drill);
}

/** Drive the lanes: the ground is sown along the middle of the lane, as far as the drill has come. */
function sowBehind(world: World, job: SowJob, from: Point2, to: Point2): void {
    const { tractor, drill, trip } = job;
    const i = tractor.target;
    if (!trip || i < trip.workFrom || i >= trip.workTo) return;
    job.worked += Math.hypot(to[0] - from[0], to[1] - from[1]);
    if (!tractor.path[i]!.working) return;
    const [a, b] = [tractor.path[i - 1]!, tractor.path[i]!];
    const heading = Math.atan2(b.x - a.x, b.z - a.z);
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    const reached = (drill.position[0] - a.x) * sin + (drill.position[1] - a.z) * cos;
    if (job.lane !== i) {
        job.lane = i;
        job.along = Math.min(0, reached);
    }
    if (reached <= job.along) return;
    const at = (along: number): Point2 => [a.x + sin * along, a.z + cos * along];
    const map = world.resource(Terrain).map!;
    const cutter: Cutter = { workWidth: drill.sowingWidth, reach: COULTERS };
    markSwath(world, job.field, at(job.along), at(reached), heading, cutter, (value, x, z) => {
        const bare = value & FIELD_ID;
        return cropGrows(map, x, z) ? bare | CROP : bare;
    });
    job.along = reached;
}

/** Move the sowing along: called after each stretch of driving. */
export function sowStep(world: World): void {
    const state = world.resource(Sowing);
    const terrain = world.resource(Terrain);
    const fields = world.resource(Fields);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from the barn.
        state.terrainVersion = terrain.version;
        for (const job of state.jobs) shelve(world, job);
        state.jobs = [];
    }
    for (const job of state.jobs) {
        const { tractor, drill } = job;
        const field = fields.list.find((f) => f.id === job.field);
        const wanted = field?.sown === job.sown;
        const home = berthOf(world, tractor);
        const shelf = berthOf(world, drill, tractor);
        if (!home || !shelf) {
            shelve(world, job);
            job.trip = null;
            job.tractor.task = null;
            continue;
        }
        if (!wanted && job.stage === "working" && job.trip) {
            // The field was cleared or deleted: bring the drill back.
            job.trip = null;
            tractor.onMove = null;
            tractor.drive(wayHome(world, tractor, tractor.position, shelf));
            tractor.task = "Returning to barn";
        }
        if (tractor.moving) continue;
        if (job.stage === "fetching") {
            tractor.couple(drill);
            job.stage = "working";
            if (!wanted) continue;
            const cutter: Cutter = { workWidth: drill.sowingWidth, reach: 2 * tractor.reachTo(drill) + COULTERS };
            job.trip = planFieldTrip(world, field!, tractor, cutter, shelf, "Sow");
            tractor.task = `Sowing ${field!.name}`;
            tractor.onMove = (from, to) => sowBehind(world, job, from, to);
            tractor.drive(job.trip.path);
        } else if (job.stage === "working") {
            tractor.uncouple();
            tractor.onMove = null;
            parkVehicle(world, drill);
            job.stage = "returning";
            job.trip = null;
            tractor.task = "Returning to barn";
            const out = shelf.barn.leaveBay(shelf.bay, tractor.length, tractor.towedWith(drill));
            tractor.drive([...out, ...wayHome(world, tractor, [out[0]!.x, out[0]!.z], home)]);
        } else {
            if (tractor.trailer) tractor.couple(tractor.trailer);
            parkVehicle(world, tractor);
        }
        fields.version++;
    }
    state.jobs = state.jobs.filter((job) => job.tractor.task !== null);
}

export const SowingPlugin: Plugin = {
    name: "Sowing",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(sowStep);
    },
};
