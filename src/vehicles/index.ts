import { type Plugin, Transform, type World } from "@dylanebert/shallot";
import { Clock, ClockPlugin, DRIVE_STEP, gameDelta, smoothCost } from "../economy/clock";
import { mayBeSeen, RtsCamera } from "../rts-camera";
import { Terrain, TerrainPlugin } from "../terrain";
import { loadModels } from "../assets";
import { rayBox } from "../picking";
import { Carrier, Implement } from "./categories";
import { VEHICLE_MODELS } from "./models";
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

/** Create a vehicle's entities and start updating it each frame. */
export function addVehicle<V extends Vehicle>(world: World, vehicle: V): V {
    const vehicles = world.resource(Vehicles);
    vehicle.id = vehicles.nextId++;
    vehicle.spawn(world);
    vehicles.list.push(vehicle);
    return vehicle;
}

/** Remove a vehicle and its entities. */
export function removeVehicle(world: World, vehicle: Vehicle): void {
    const vehicles = world.resource(Vehicles);
    vehicles.list = vehicles.list.filter((v) => v !== vehicle);
    if (vehicles.selected === vehicle.id) vehicles.selected = 0;
    if (vehicles.hovered === vehicle.id) vehicles.hovered = 0;
    vehicle.despawn(world);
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

/** Load every vehicle model's glTF asset. */
export const loadVehicleAssets = (world: World): Promise<void> => loadModels(world, VEHICLE_MODELS.map((Model) => new Model().asset), "vehicle");

/** Jobs that direct vehicles, run after each stretch of driving with the seconds it took. */
export const VehicleJobs = {
    create: () => [] as ((world: World, seconds: number) => void)[],
};

/** Whether the machines are being driven now, and the number of the frame's driving, `run`: what stays the same for all its steps can be looked up once. */
export const Driving = { create: () => ({ on: false, run: 0 }) };

/** Seconds after parking until every moving part of a machine has come to rest. */
const SETTLED = 12;

/** Whether a machine stands in its bay with nothing on it that moves. */
const atRest = (vehicle: Vehicle): boolean => vehicle.rested > SETTLED;

/** Drive every vehicle forward by `seconds`, and let the jobs decide what comes next. */
function driveVehicles(world: World, seconds: number): void {
    for (const vehicle of world.resource(Vehicles).list) {
        const parked = vehicle.home !== null && vehicle.task === null && !vehicle.engaged && !vehicle.moving && !(vehicle instanceof Implement && vehicle.tractor) && !(vehicle instanceof Carrier && vehicle.implement);
        vehicle.rested = parked ? vehicle.rested + seconds : 0;
        if (!atRest(vehicle)) vehicle.advance(seconds);
    }
    for (const job of world.resource(VehicleJobs)) job(world, seconds);
}

/** Drive every vehicle forward by `seconds`, let the jobs decide what comes next, and update the entities. */
export function advanceVehicles(world: World, seconds: number): void {
    driveVehicles(world, seconds);
    for (const vehicle of world.resource(Vehicles).list) vehicle.sync(world);
}

/** Meters from the camera within which every machine is posed in every frame. */
const POSED_WITHIN = 250;
/** How far a machine further away may move before it is posed again, as a share of its distance: less than a pixel. */
const UNSEEN_MOVE = 0.0005;
/** Frames in which every machine is posed at least once: those further away, and those at rest, whose ground may have changed. */
const POSED_EVERY = 16;
const RESTING_EVERY = 64;

const Posing = { create: () => ({ frame: 0, ground: "" }) };

/** Update the entities of the machines that moved, as far as that can be seen. */
function poseVehicles(world: World): void {
    const state = world.resource(Posing);
    const terrain = world.resource(Terrain);
    const { camera } = world.resource(RtsCamera);
    const { translation } = world.storage(Transform);
    const [cx, cy, cz] = camera ? [translation.x.get(camera), translation.y.get(camera), translation.z.get(camera)] : [0, 0, 0];
    const ground = `${terrain.version} ${terrain.shape}`;
    const everything = ground !== state.ground || !camera;
    state.ground = ground;
    state.frame++;
    for (const [i, vehicle] of world.resource(Vehicles).list.entries()) {
        // What is in tow is posed with what tows it.
        if (vehicle instanceof Implement && vehicle.tractor) continue;
        const { posed, position } = vehicle;
        if (posed && !everything) {
            const turn = (state.frame + i) % (atRest(vehicle) ? RESTING_EVERY : POSED_EVERY) === 0;
            const moved = Math.hypot(position[0] - posed.x, position[1] - posed.z) + Math.abs(vehicle.shownHeading - posed.heading) * vehicle.length;
            const distance = Math.hypot(position[0] - cx, cy, position[1] - cz);
            if (!turn && moved <= (atRest(vehicle) ? 1e-6 : distance < POSED_WITHIN ? -1 : distance * UNSEEN_MOVE)) continue;
            // Room around it for its shadow, and for coming into view before the next frame.
            if (!turn && !mayBeSeen(world, position[0], 0, position[1], 80)) continue;
        }
        vehicle.sync(world);
    }
}

/** Drive for some seconds of game time in short steps, and keep count of what a step costs. */
function drive(world: World, seconds: number): void {
    if (seconds <= 1e-9) return;
    const clock = world.resource(Clock);
    const driving = world.resource(Driving);
    const start = performance.now();
    let steps = 0;
    Object.assign(driving, { on: true, run: driving.run + 1 });
    try {
        for (let left = seconds; left > 1e-9; left -= DRIVE_STEP, steps++) driveVehicles(world, Math.min(left, DRIVE_STEP));
    } finally {
        driving.on = false;
    }
    clock.stepCost = smoothCost(clock.stepCost, (performance.now() - start) / steps);
}

export const VehiclesPlugin: Plugin = {
    name: "Vehicles",
    dependencies: [TerrainPlugin, ClockPlugin],
    initialize: loadVehicleAssets,
    systems: [
        {
            name: "Vehicles/Drive",
            update(world) {
                drive(world, gameDelta(world));
                poseVehicles(world);
            },
        },
    ],
};
