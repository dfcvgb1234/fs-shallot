import { Baler, BaleTrailer, CropCare, DiscHarrow, Drill, Harvester, Header, HeaderWagon, Implement, Mower, Plough, SelfPropelledSprayer, SemiTruck, suppliesIn, Tillage, TILLAGE_GAIN, Tractor, Trailer, Truck, WaterTanker } from "./categories";
import { BarnWagon, BoxTrailer, LivestockTrailer, Tanker } from "./cargo";
import { isLoader } from "./loaders";
import { amountText, goodName } from "../goods";
import type { Vehicle, VehicleCategory } from "./vehicle";

/** Display names of the categories. */
export const VEHICLE_CATEGORIES: Record<VehicleCategory, string> = {
    harvester: "Harvester",
    tractor: "Tractor",
    truck: "Truck",
    loader: "Loader",
    trailer: "Trailer",
    "semi-trailer": "Semi-trailer",
    drill: "Seed drill",
    header: "Header",
    "header-wagon": "Header wagon",
    plough: "Plough",
    cultivator: "Stubble cultivator",
    "disc-harrow": "Disc harrow",
    seedbed: "Seedbed cultivator",
    spreader: "Fertilizer spreader",
    sprayer: "Field sprayer",
    "self-propelled": "Self-propelled sprayer",
    mower: "Mower",
    baler: "Baler",
    "bale-trailer": "Bale trailer",
    tanker: "Tanker",
    "livestock-trailer": "Livestock trailer",
    "water-tanker": "Water tanker",
    "feed-mixer": "Feed mixer wagon",
    "straw-blower": "Straw blower",
    "manure-spreader": "Manure spreader",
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
    if (driver.rainedOff) return "Waiting for dry weather";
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
            ...(isLoader(vehicle) ? [["Front loader", `${whole(vehicle.bucket.capacity)} L`] as [string, string]] : []),
        ];
    if (vehicle instanceof SemiTruck)
        return [
            ["Power", `${whole(vehicle.power)} hp`],
            ["Towing capacity", `${whole(vehicle.towCapacity)} kg`],
            ["Pulls", "Semi-trailers"],
        ];
    if (isLoader(vehicle))
        return [
            ["Bucket", `${whole(vehicle.bucket.capacity)} L`],
            ["Loads", "Grain from a flat grain storage"],
        ];
    if (vehicle instanceof Truck || vehicle instanceof Trailer)
        return [
            ["Cargo capacity", `${whole(vehicle.cargoCapacity)} kg`],
            ["Grain it holds", `${whole(vehicle.bed.capacity)} L`],
            ["Unloading", `${whole(vehicle.bed.unloadRate)} L/s`],
            // What a semi-truck has to be strong enough for.
            ...(vehicle instanceof Trailer && vehicle.coupling === "plate" ? [["Weight, loaded", `${whole(vehicle.grossMass)} kg`] as [string, string]] : []),
        ];
    if (vehicle instanceof BoxTrailer)
        return [
            ["Cargo capacity", `${whole(vehicle.cargoCapacity)} kg`],
            ["Use", "Goods on pallets"],
            ["Weight, loaded", `${whole(vehicle.grossMass)} kg`],
        ];
    if (vehicle instanceof Drill)
        return [
            ["Sowing width", `${vehicle.sowingWidth} m`],
            ["Seed it holds", `${whole(vehicle.tank)} L`],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    if (vehicle instanceof HeaderWagon) return [["Weight", `${whole(vehicle.mass)} kg`]];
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
    if (vehicle instanceof Mower)
        return [
            ["Cutting width", `${vehicle.cuttingWidth} m`],
            ["Power needed", `${whole(vehicle.powerNeeded)} hp`],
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
    if (vehicle instanceof Tanker)
        return [
            ["Tank", `${whole(vehicle.tank)} L`],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    if (vehicle instanceof LivestockTrailer)
        return [
            ["Animals it holds", `${vehicle.spaces.cattle} cattle, ${vehicle.spaces.pigs} pigs or ${vehicle.spaces.sheep} sheep`],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    if (vehicle instanceof BarnWagon)
        return [
            ["Holds", vehicle.use === "feed" ? `${amountText("hay", vehicle.carries.hay ?? 0)} of hay or ${amountText("barley", vehicle.carries.barley ?? 0)} of grain` : `${amountText("straw", vehicle.carries.straw ?? 0)} of straw`],
            ["Use", vehicle.use === "feed" ? "Feeding animals" : "Bedding animals down"],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    if (vehicle instanceof WaterTanker)
        return [
            ["Working width", `${vehicle.toolWidth} m`],
            ["Tank", `${whole(vehicle.tank)} L`],
            ["Use", "Watering crops"],
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    if (vehicle instanceof CropCare || vehicle instanceof SelfPropelledSprayer)
        return [
            ["Working width", `${vehicle.toolWidth} m`],
            [{ spreader: "Hopper", sprayer: "Tank", "manure-spreader": "Holds" }[vehicle.care], `${whole(vehicle.tank)} L`],
            ["Use", { spreader: "Solid fertilizer", sprayer: "Liquid fertilizer, herbicide", "manure-spreader": "Manure" }[vehicle.care]],
            ...(vehicle instanceof SelfPropelledSprayer ? [["Power", `${whole(vehicle.power)} hp`] as [string, string]] : []),
            ["Weight", `${whole(vehicle.mass)} kg`],
        ];
    return [];
}

/**
 * A vehicle's stats as its card shows them. The values under "Now" change as it drives; which rows there are
 * never does.
 */
export function vehicleStats(vehicle: Vehicle): StatSection[] {
    const hold = suppliesIn(vehicle);
    return [
        {
            title: "Now",
            rows: [
                ["Status", vehicleActivity(vehicle)],
                ["Speed", kmh(vehicle.speed)],
                ["Fuel", `${whole(vehicle.fuel)} / ${whole(vehicle.fuelCapacity)} L`],
                ...(hold ? [["In it", hold.amount >= 1 ? `${amountText(hold.good, hold.amount)} of ${goodName(hold.good)}` : "Empty"] as [string, string]] : []),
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
