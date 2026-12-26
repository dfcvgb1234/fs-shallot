import type { Plugin, World } from "@dylanebert/shallot";
import { ClockPlugin, gameDelta } from "../economy/clock";
import { TerrainPlugin } from "../terrain";
import { loadGltfScene } from "@dylanebert/shallot/gltf";
import { Tractor } from "./categories";
import { VEHICLE_MODELS } from "./models";
import { type Vehicle, VehicleAssets } from "./vehicle";

export * from "./bed";
export * from "./categories";
export * from "./models";
export * from "./vehicle";

/** Every vehicle in the world. */
export const Vehicles = {
    create: () => ({ list: [] as Vehicle[] }),
};

/** Create a vehicle's entities and start updating it each frame. */
export function addVehicle<V extends Vehicle>(world: World, vehicle: V): V {
    vehicle.spawn(world);
    world.resource(Vehicles).list.push(vehicle);
    return vehicle;
}

/** Remove a vehicle and its entities, and the trailer it tows. */
export function removeVehicle(world: World, vehicle: Vehicle): void {
    if (vehicle instanceof Tractor && vehicle.trailer) removeVehicle(world, vehicle.trailer);
    const vehicles = world.resource(Vehicles);
    vehicles.list = vehicles.list.filter((v) => v !== vehicle);
    vehicle.despawn(world);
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
