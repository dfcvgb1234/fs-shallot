import type { Plugin, World } from "@dylanebert/shallot";
import { Clock, ClockPlugin, DRIVE_STEP, gameDelta, smoothCost } from "../economy/clock";
import { Terrain, TerrainPlugin } from "../terrain";
import { rayBox } from "../picking";
import { Carrier, Implement } from "./categories";
import { compose, IDENTITY, type Vec3 } from "./rig";
import type { Vehicle } from "./vehicle";

export * from "./bed";
export * from "./cargo";
export * from "./categories";
export * from "./hold";
export * from "./livestock";
export * from "./models";
export * from "./stats";
export * from "./vehicle";

/** Every vehicle in the world. */
export const Vehicles = {
    create: () => ({
        list: [] as Vehicle[],
        nextId: 1,
        /** id of the selected vehicle, or 0 */
        selected: 0,
        /** id of the vehicle under the cursor, or 0 */
        hovered: 0,
    }),
};

/** Put a vehicle in the world and start driving it. */
export function addVehicle<V extends Vehicle>(world: World, vehicle: V): V {
    const vehicles = world.resource(Vehicles);
    vehicle.id = vehicles.nextId++;
    vehicles.list.push(vehicle);
    return vehicle;
}

/** Take a vehicle out of the world. */
export function removeVehicle(world: World, vehicle: Vehicle): void {
    const vehicles = world.resource(Vehicles);
    vehicles.list = vehicles.list.filter((v) => v !== vehicle);
    if (vehicles.selected === vehicle.id) vehicles.selected = 0;
    if (vehicles.hovered === vehicle.id) vehicles.hovered = 0;
}

export function selectVehicle(world: World, id: number): void {
    world.resource(Vehicles).selected = id;
}

/** The first vehicle a ray meets, and how far along the ray, or null. */
export function vehicleOnRay(world: World, origin: Vec3, direction: Vec3): { vehicle: Vehicle; distance: number } | null {
    let best: { vehicle: Vehicle; distance: number } | null = null;
    for (const vehicle of world.resource(Vehicles).list) {
        const root = vehicle.groundPose(world);
        for (const part of vehicle.parts()) {
            const pose = compose(root, { translation: part.offset, rotation: IDENTITY, scale: 1 });
            const distance = rayBox(origin, direction, pose, part.size);
            if (distance !== null && distance < (best?.distance ?? Infinity)) best = { vehicle, distance };
        }
    }
    return best;
}

/** Jobs that direct vehicles, run after each stretch of driving with the seconds it took. */
export const VehicleJobs = {
    create: () => [] as ((world: World, seconds: number) => void)[],
};

/**
 * Whether the machines are being driven now, and the number of the frame's driving, `run`: what stays the same for all
 * its steps can be looked up once. What draws them is told of a frame's last step, `before` and `after` it.
 */
export const Driving = {
    create: () => ({ on: false, run: 0, /** the ground the jobs last ran on */ ground: -1, before: [] as ((world: World) => void)[], after: [] as ((world: World) => void)[] }),
};

/** Seconds after parking until every moving part of a machine has come to rest. */
const SETTLED = 12;

/** Whether a machine stands in its bay with nothing on it that moves. */
export const atRest = (vehicle: Vehicle): boolean => vehicle.rested > SETTLED;

/** Drive every vehicle forward by `seconds`, and let the jobs decide what comes next. */
export function advanceVehicles(world: World, seconds: number): void {
    for (const vehicle of world.resource(Vehicles).list) {
        const parked = vehicle.home !== null && vehicle.task === null && !vehicle.engaged && !vehicle.moving && !(vehicle instanceof Implement && vehicle.tractor) && !(vehicle instanceof Carrier && vehicle.implement);
        vehicle.rested = parked ? vehicle.rested + seconds : 0;
        if (!atRest(vehicle)) vehicle.advance(seconds);
    }
    for (const job of world.resource(VehicleJobs)) job(world, seconds);
}

/** Drive for some seconds of game time, a tick at a time, and keep count of what a step costs. */
function drive(world: World, seconds: number): void {
    const steps = Math.round(seconds / DRIVE_STEP);
    const { version } = world.resource(Terrain);
    const moved = world.resource(Driving).ground !== version;
    world.resource(Driving).ground = version;
    if (!steps) {
        // On a new map the jobs of the old one end at once, or they would take those given before the next tick with them.
        if (moved) for (const job of world.resource(VehicleJobs)) job(world, 0);
        return;
    }
    const clock = world.resource(Clock);
    const driving = world.resource(Driving);
    const start = performance.now();
    Object.assign(driving, { on: true, run: driving.run + 1 });
    try {
        for (let step = 1; step <= steps; step++) {
            if (step === steps) for (const look of driving.before) look(world);
            advanceVehicles(world, DRIVE_STEP);
        }
        for (const look of driving.after) look(world);
    } finally {
        driving.on = false;
    }
    clock.stepCost = smoothCost(clock.stepCost, (performance.now() - start) / steps);
}

export const VehiclesPlugin: Plugin = {
    name: "Vehicles",
    dependencies: [TerrainPlugin, ClockPlugin],
    systems: [
        {
            name: "Vehicles/Drive",
            update(world) {
                drive(world, gameDelta(world));
            },
        },
    ],
};
