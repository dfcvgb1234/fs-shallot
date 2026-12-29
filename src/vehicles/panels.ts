import type { World } from "@dylanebert/shallot";
import { balesText } from "../bales";
import type { Point2 } from "../fields/geometry";
import { amountText } from "../goods";
import { Intake } from "../planning/intake";
import { homeParking } from "../structures";
import { driverOf, hasLentDriver } from "../workers";
import { BaleTrailer, cargoOf, Harvester, HeaderWagon, Implement, isLoader, type StatSection, suppliesIn, type Vehicle, vehicleActivity, Vehicles, vehicleStats } from ".";

/** What the panels about machines show, as plain data (see ../sim/panels). */

/** What a vehicle is doing, and the goods or bales on board. */
export function machineStatus(vehicle: Vehicle): string {
    const task = vehicleActivity(vehicle);
    if (vehicle instanceof BaleTrailer && vehicle.count > 0) return `${task} · ${balesText(vehicle.count, vehicle)}`;
    if (isLoader(vehicle) && vehicle.bucket.load >= 1) return `${task} · ${amountText(vehicle.bucket.crop, vehicle.bucket.load)}`;
    const { good, amount } = vehicle instanceof Harvester ? { good: vehicle.crop, amount: vehicle.grain } : (cargoOf(vehicle) ?? suppliesIn(vehicle) ?? { good: "wheat", amount: 0 } as const);
    return Math.round(amount) > 0 ? `${task} · ${amountText(good, amount)}` : task;
}

/** Every machine, and what it is doing. A header's wagon is part of the header. */
export const machines = (world: World) => world.resource(Vehicles).list.filter((vehicle) => !(vehicle instanceof HeaderWagon)).map((vehicle) => ({ id: vehicle.id, model: vehicle.model, color: vehicle.color, status: machineStatus(vehicle) }));

/** A vehicle's stats, with who drives it. */
function sections(world: World, vehicle: Vehicle): StatSection[] {
    const [now, ...rest] = vehicleStats(vehicle);
    if (vehicle instanceof Implement || world.resource(Intake).sandbox) return [now!, ...rest];
    const driver = driverOf(world, vehicle) ?? (vehicle.task === null ? "–" : hasLentDriver(world, vehicle) ? "Working the loader" : "Waiting for one");
    return [{ ...now!, rows: [...now!.rows, ["Driver", driver]] }, ...rest];
}

/** One machine: its stats, and where it is kept. */
export function machine(world: World, { id }: { id: number }) {
    const vehicle = world.resource(Vehicles).list.find((v) => v.id === id);
    if (!vehicle) return null;
    const home = homeParking(world, vehicle);
    return { id, model: vehicle.model, color: vehicle.color, sections: sections(world, vehicle), home: home && { id: home.id, name: home.name } };
}

/** One or more waypoints in a row that are there for the same reason. */
export interface PathStep {
    /** numbers of its first and last waypoint in the path, from 1 */
    first: number;
    last: number;
    why: string;
    /** where its last waypoint is */
    at: Point2;
    /** meters of driving left to there */
    distance: number;
    /** m/s allowed on the way there */
    speed: number;
    reverse: boolean;
    /** the vehicle stops there until its job sends it on */
    stop: boolean;
}

/** What is left of a vehicle's path, starting with the waypoint it is driving to. */
export function pathSteps(vehicle: Vehicle): PathStep[] {
    const steps: PathStep[] = [];
    let [x, z] = vehicle.position;
    let distance = 0;
    for (let i = vehicle.target; i < vehicle.path.length; i++) {
        const point = vehicle.path[i]!;
        distance += Math.hypot(point.x - x, point.z - z);
        [x, z] = [point.x, point.z];
        const step: PathStep = {
            first: i + 1,
            last: i + 1,
            why: point.why ?? "Waypoint",
            at: [x, z],
            distance,
            speed: vehicle.cruise(i),
            reverse: !!point.reverse,
            stop: vehicle.stopAt === i + 1,
        };
        const before = steps[steps.length - 1];
        // The one being driven to is always shown by itself.
        if (before && before.first !== vehicle.target + 1 && before.why === step.why && !before.stop) step.first = before.first;
        if (before && step.first === before.first) steps.pop();
        steps.push(step);
    }
    return steps;
}

/** Vehicles that find their own way: all but what is towed. */
const drivers = (world: World) => world.resource(Vehicles).list.filter((v) => !(v instanceof Implement));

/**
 * The way each of those has yet to go, in the same order as `paths`: x, z and whether it reverses there (1 or 0) of one
 * waypoint after the other. In one row of numbers, as there can be tens of thousands and they are looked up every frame.
 */
export const routes = (world: World) =>
    drivers(world).map(({ id, path, target }) => {
        const ahead: number[] = [];
        for (let i = target; i < path.length; i++) ahead.push(path[i]!.x, path[i]!.z, path[i]!.reverse ? 1 : 0);
        return { id, ahead };
    });

/** What every vehicle that finds its own way is on its way for. */
export const paths = (world: World) =>
    drivers(world).map((vehicle) => ({
        id: vehicle.id,
        model: vehicle.model,
        /** what it does, or null */
        task: vehicle.task,
        holding: vehicle.holding,
        /** m/s */
        speed: vehicle.speed,
        /** how many waypoints its path has, those behind it included */
        waypoints: vehicle.path.length,
        steps: pathSteps(vehicle),
    }));
