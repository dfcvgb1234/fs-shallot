import type { Plugin, World } from "@dylanebert/shallot";
import { ClockPlugin, gameDelta } from "../economy/clock";
import { TerrainPlugin } from "../terrain";
import { loadGltfScene } from "@dylanebert/shallot/gltf";
import { Tractor } from "./categories";
import { rayBox } from "../picking";
import { VEHICLE_MODELS } from "./models";
import { compose, IDENTITY, type Vec3 } from "./rig";
import { type Vehicle, VehicleAssets } from "./vehicle";

export * from "./bed";
export * from "./categories";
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

/** Remove a vehicle and its entities, and the trailer it tows. */
export function removeVehicle(world: World, vehicle: Vehicle): void {
    if (vehicle instanceof Tractor && vehicle.trailer) removeVehicle(world, vehicle.trailer);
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

/**
 * Load every vehicle model's glTF asset. A model that fails to load is reported and drawn as boxes, so a
 * missing file never stops the game.
 */
export async function loadVehicleAssets(world: World): Promise<void> {
    const assets = world.resource(VehicleAssets);
    const paths = new Set(VEHICLE_MODELS.map((Model) => new Model().asset).filter((a) => a !== null));
    await Promise.all(
        [...paths].map(async (path) => {
            try {
                assets.models.set(path, await loadGltfScene(world, new URL(path, assets.base)));
            } catch (error) {
                console.warn(`vehicle model ${path} failed to load; drawing boxes`, error);
            }
        }),
    );
}

/** Jobs that direct vehicles, run after each stretch of driving with the seconds it took. */
export const VehicleJobs = {
    create: () => [] as ((world: World, seconds: number) => void)[],
};

/** Drive every vehicle forward by `seconds`, update its entities, and let the jobs decide what comes next. */
export function advanceVehicles(world: World, seconds: number): void {
    for (const vehicle of world.resource(Vehicles).list) {
        vehicle.advance(seconds);
        vehicle.sync(world);
    }
    for (const job of world.resource(VehicleJobs)) job(world, seconds);
}

export const VehiclesPlugin: Plugin = {
    name: "Vehicles",
    dependencies: [TerrainPlugin, ClockPlugin],
    initialize: loadVehicleAssets,
    systems: [
        {
            name: "Vehicles/Drive",
            update(world) {
                // On game time, in short steps so that a fast clock drives as well as a slow one.
                for (let left = gameDelta(world); left > 1e-9; left -= 0.1) advanceVehicles(world, Math.min(left, 0.1));
            },
        },
    ],
};
