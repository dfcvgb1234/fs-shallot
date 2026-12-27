import { Baler, BaleTrailer, DiscHarrow, Drill, Harvester, Header, Implement, Plough, Support, Tillage, TILLAGE_GAIN, Tractor, Trailer, Truck } from "./categories";
import type { Vehicle, VehicleCategory } from "./vehicle";

/** Display names of the categories. */
export const VEHICLE_CATEGORIES: Record<VehicleCategory, string> = {
    harvester: "Harvester",
    tractor: "Tractor",
    truck: "Truck",
    support: "Support",
    trailer: "Trailer",
    drill: "Seed drill",
    header: "Header",
    plough: "Plough",
    cultivator: "Stubble cultivator",
    "disc-harrow": "Disc harrow",
    seedbed: "Seedbed cultivator",
    baler: "Baler",
    "bale-trailer": "Bale trailer",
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
    const driver = vehicle instanceof Implement ? (vehicle.tractor ?? vehicle) : vehicle;
    return driver.task ?? "Parked";
}

/** The values only this kind of vehicle has. */
function kindRows(vehicle: Vehicle): StatSection["rows"] {
    if (vehicle instanceof Harvester)
        return [
            vehicle.detachable ? ["Widest header", `${vehicle.maxHeaderWidth} m`] : ["Cutting width", `${vehicle.harvestWidth} m`],
            ["Grain tank", `${whole(vehicle.grainTankCapacity)} L`],
            ["Unloading", `${whole(vehicle.unloadRate)} L/s`],
        ];
    if (vehicle instanceof Tractor)
        return [
            ["Power", `${whole(vehicle.power)} hp`],
            ["Towing capacity", `${whole(vehicle.towCapacity)} kg`],
            ["Widest implement", `${vehicle.maxImplementWidth} m`],
        ];
    if (vehicle instanceof Truck || vehicle instanceof Trailer)
        return [
            ["Cargo capacity", `${whole(vehicle.cargoCapacity)} kg`],
            ["Grain it holds", `${whole(vehicle.bed.capacity)} L`],
            ["Unloading", `${whole(vehicle.bed.unloadRate)} L/s`],
        ];
    if (vehicle instanceof Drill)
        return [
            ["Sowing width", `${vehicle.sowingWidth} m`],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    if (vehicle instanceof Header)
        return [
            ["Cutting width", `${vehicle.cuttingWidth} m`],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    if (vehicle instanceof Tillage)
        return [
            ["Working width", `${vehicle.workingWidth} m`],
            ["Next crop's yield", `+${whole(TILLAGE_GAIN[vehicle.category] * 100)}%`],
            [vehicle instanceof Plough ? "Furrows" : vehicle instanceof DiscHarrow ? "Discs" : "Tines", `${vehicle.tools}`],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    if (vehicle instanceof Baler) {
        const { height, width, length, mass } = vehicle.bale;
        return [
            ["Pickup width", `${vehicle.pickupWidth} m`],
            ["Bales", `${height} × ${width} × ${length} m, ${whole(mass)} kg`],
            ["Power needed", `${whole(vehicle.powerNeeded)} hp`],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    }
    if (vehicle instanceof BaleTrailer)
        return [
            ["Cargo capacity", `${whole(vehicle.cargoCapacity)} kg`],
            ["Bales it holds", `${whole(vehicle.capacity("small"))} small, ${vehicle.capacity("medium")} medium or ${vehicle.capacity("large")} large`],
            ["Loads", vehicle.selfLoading ? "By itself, off the field" : "At a hay shelter"],
            ["Weight", `${whole(vehicle.mass)} kg`],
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
