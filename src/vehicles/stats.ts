import { Harvester, Support, Tractor, Truck } from "./categories";
import type { Vehicle, VehicleCategory } from "./vehicle";

/** Display names of the categories. */
export const VEHICLE_CATEGORIES: Record<VehicleCategory, string> = {
    harvester: "Harvester",
    tractor: "Tractor",
    truck: "Truck",
    support: "Support",
};

/** A titled group of a vehicle's stats, as label and value. */
export interface StatSection {
    title: string;
    rows: [label: string, value: string][];
}

const whole = (value: number) => Math.round(value).toLocaleString("en-US");
const kmh = (metersPerSecond: number) => `${whole(metersPerSecond * 3.6)} km/h`;

/** What a vehicle is doing now. */
export function vehicleActivity(vehicle: Vehicle): string {
    return vehicle.task ?? "Parked";
}

/** The values only this kind of vehicle has. */
function kindRows(vehicle: Vehicle): StatSection["rows"] {
    if (vehicle instanceof Harvester)
        return [
            ["Cutting width", `${vehicle.harvestWidth} m`],
            ["Grain tank", `${whole(vehicle.grainTankCapacity)} L`],
            ["Unloading", `${whole(vehicle.unloadRate)} L/s`],
        ];
    if (vehicle instanceof Tractor)
        return [
            ["Power", `${whole(vehicle.power)} hp`],
            ["Towing capacity", `${whole(vehicle.towCapacity)} kg`],
            ["Widest implement", `${vehicle.maxImplementWidth} m`],
        ];
    if (vehicle instanceof Truck)
        return [
            ["Cargo capacity", `${whole(vehicle.cargoCapacity)} kg`],
            ["Cargo volume", `${whole(vehicle.cargoVolume)} m³`],
            ["Unloading", `${whole(vehicle.unloadRate)} L/s`],
        ];
    if (vehicle instanceof Support)
        return [
            ["Fuel to hand out", `${whole(vehicle.supplyCapacity)} L`],
            ["Refuelling", `${whole(vehicle.supplyRate)} L/s`],
            ["Service range", `${vehicle.serviceRange} m`],
        ];
    return [];
}

/**
 * A vehicle's stats as its card shows them. The values under "Now" change as it drives; which rows there are
 * never does.
 */
export function vehicleStats(vehicle: Vehicle): StatSection[] {
    return [
        {
            title: "Now",
            rows: [
                ["Status", vehicleActivity(vehicle)],
                ["Speed", kmh(vehicle.speed)],
                ["Fuel", `${whole(vehicle.fuel)} / ${whole(vehicle.fuelCapacity)} L`],
            ],
        },
        { title: VEHICLE_CATEGORIES[vehicle.category], rows: kindRows(vehicle) },
        {
            title: "Driving",
            rows: [
                ["Top speed", kmh(vehicle.topSpeed)],
                ["Working speed", kmh(vehicle.workingSpeed)],
                ["Fuel use", `${vehicle.fuelPerKm} L/km`],
            ],
        },
        {
            title: "Size",
            rows: [["Length × width × height", `${vehicle.length} × ${vehicle.width} × ${vehicle.height} m`]],
        },
    ];
}
