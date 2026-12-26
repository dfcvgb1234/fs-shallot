import type { Plugin, World } from "@dylanebert/shallot";
import { drawLine, LinesPlugin } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import type { Point2 } from "../fields/geometry";
import { drapedLine, postSize } from "../fields/outline";
import type { Vec3 } from "../picking";
import { heightAt, Terrain } from "../terrain";
import { Implement, type Vehicle, Vehicles, VehiclesPlugin } from "../vehicles";

/** Shows where vehicles are going: their paths on the map here, and labels and a list in `../ui-paths`. */
export const PathDebug = {
    create: () => ({ enabled: false }),
};

/** Path colors, one per vehicle in turn. */
const COLORS = [0x5fd0ff, 0xffc94d, 0xc792ea, 0x7be38b, 0xff9f68, 0xff8fc7];
/** Reversing legs, whoever drives them. */
const REVERSE = 0xff4d3d;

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
export function drivers(world: World): Vehicle[] {
    return world.resource(Vehicles).list.filter((v) => !(v instanceof Implement));
}

/** A vehicle's path color, by its place among the drivers. */
export function pathColor(world: World, vehicle: Vehicle): number {
    return COLORS[Math.max(0, drivers(world).indexOf(vehicle)) % COLORS.length]!;
}

/** The top of the post drawn at a waypoint, where its label goes. */
export function postTop(world: World, [x, z]: Point2, current: boolean): Vec3 {
    const map = world.resource(Terrain).map;
    return [x, (map ? Math.max(heightAt(map, x, z), 0) : 0) + postSize(world) * (current ? 2 : 1), z];
}

/** Draw every vehicle's remaining path: a line on the ground and a post at each waypoint, a tall one at the next. */
export function drawPaths(world: World): void {
    const map = world.resource(Terrain).map;
    if (!map) return;
    for (const vehicle of drivers(world)) {
        const color = pathColor(world, vehicle);
        let from = vehicle.position;
        for (let i = vehicle.target; i < vehicle.path.length; i++) {
            const point = vehicle.path[i]!;
            const to: Point2 = [point.x, point.z];
            const current = i === vehicle.target;
            const shade = point.reverse ? REVERSE : color;
            drapedLine(world, map, from, to, shade, current ? 5 : 2.5);
            const top = postTop(world, to, current);
            drawLine(world, [top[0], Math.max(heightAt(map, ...to), 0), top[2]], top, shade, { width: current ? 5 : 2.5, depthBias: -0.02 });
            from = to;
        }
    }
}

export const PathDebugPlugin: Plugin = {
    name: "PathDebug",
    dependencies: [VehiclesPlugin, LinesPlugin],
    systems: [
        {
            name: "PathDebug/Draw",
            update(world) {
                const debug = world.resource(PathDebug);
                if (world.resource(Devices).keys.pressed.has("KeyV")) debug.enabled = !debug.enabled;
                if (debug.enabled) drawPaths(world);
            },
        },
    ],
};
