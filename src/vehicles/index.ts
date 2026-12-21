import type { Plugin, World } from "@dylanebert/shallot";
import { TerrainPlugin } from "../terrain";
import type { Vehicle } from "./vehicle";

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

/** Remove a vehicle and its entities. */
export function removeVehicle(world: World, vehicle: Vehicle): void {
    const vehicles = world.resource(Vehicles);
    vehicles.list = vehicles.list.filter((v) => v !== vehicle);
    vehicle.despawn(world);
}

/** Drive every vehicle forward by `seconds` and update its entities. */
export function advanceVehicles(world: World, seconds: number): void {
    for (const vehicle of world.resource(Vehicles).list) {
        if (!vehicle.moving) continue;
        vehicle.advance(seconds);
        vehicle.sync(world);
    }
}

export const VehiclesPlugin: Plugin = {
    name: "Vehicles",
    dependencies: [TerrainPlugin],
    systems: [
        {
            name: "Vehicles/Drive",
            update(world) {
                advanceVehicles(world, Math.min(world.time.deltaTime, 0.1));
            },
        },
    ],
};
