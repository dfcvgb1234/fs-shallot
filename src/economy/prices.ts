import type { BarrierType } from "../barriers/pieces";
import type { ContractWork } from "../contracts/state";
import type { RoadType } from "../roads/graph";
import type { WorkerKind } from "../structures/housing";
import type { StructureKind } from "../structures/structure";
import type { Surface } from "../terrain/ground";
import type { VehicleCategory } from "../vehicles/vehicle";
import type { Species } from "../vegetation/placement";

/** Every price and building time in the game. Money is in euros, times in months. */

export const STARTING_MONEY = 500_000;

export interface Price {
    cost: number;
    months: number;
}

export const STRUCTURE_PRICES: Record<StructureKind, Price> = {
    "vehicle-barn": { cost: 40_000, months: 2 },
    "parking-small": { cost: 1_500, months: 0.5 },
    "parking-large": { cost: 2_500, months: 0.5 },
    "combine-parking": { cost: 8_000, months: 0.5 },
    "combine-barn": { cost: 35_000, months: 2 },
    "carport-small": { cost: 6_000, months: 1 },
    "carport-large": { cost: 11_000, months: 1 },
    farmhouse: { cost: 80_000, months: 5 },
    "workers-cabin": { cost: 18_000, months: 1.5 },
    shed: { cost: 12_000, months: 1 },
    greenhouse: { cost: 18_000, months: 1.5 },
    silo: { cost: 25_000, months: 2 },
    "flat-storage": { cost: 40_000, months: 3 },
    "hay-shelter": { cost: 10_000, months: 1 },
    "slurry-tank": { cost: 20_000, months: 2 },
    "water-tank": { cost: 12_000, months: 1 },
    "water-pump": { cost: 22_000, months: 1.5 },
    sprinkler: { cost: 9_000, months: 0.5 },
    "seed-silo": { cost: 12_000, months: 1 },
    "fertilizer-silo": { cost: 9_000, months: 1 },
    "liquid-tank": { cost: 8_000, months: 1 },
    // What these earn, and how soon that pays for them, is reckoned in ../production/recipes.
    "seed-plant": { cost: 45_000, months: 2 },
    "grain-mill": { cost: 160_000, months: 4 },
    dairy: { cost: 180_000, months: 4 },
    spinnery: { cost: 90_000, months: 3 },
    butcher: { cost: 120_000, months: 3 },
    // And these, with the animals in them, in ../animals/herds.
    "livestock-barn": { cost: 90_000, months: 4 },
    "sheep-barn": { cost: 35_000, months: 3 },
    pigsty: { cost: 70_000, months: 4 },
    "manure-store": { cost: 12_000, months: 1 },
    // Not the player's own building: it only has to be put somewhere.
    market: { cost: 0, months: 0 },
};

/** What a vehicle of each kind costs, and how long until it is delivered, unless its model has a price of its own. */
export const VEHICLE_PRICES: Record<VehicleCategory, Price> = {
    harvester: { cost: 120_000, months: 3 },
    tractor: { cost: 45_000, months: 2 },
    truck: { cost: 60_000, months: 2 },
    loader: { cost: 85_000, months: 2 },
    trailer: { cost: 15_000, months: 1 },
    "semi-trailer": { cost: 28_000, months: 1 },
    drill: { cost: 20_000, months: 1 },
    header: { cost: 35_000, months: 1 },
    // It comes with the header.
    "header-wagon": { cost: 0, months: 0 },
    plough: { cost: 18_000, months: 1 },
    cultivator: { cost: 20_000, months: 1 },
    "disc-harrow": { cost: 24_000, months: 1 },
    seedbed: { cost: 14_000, months: 1 },
    spreader: { cost: 9_000, months: 1 },
    sprayer: { cost: 14_000, months: 1 },
    "self-propelled": { cost: 290_000, months: 3 },
    mower: { cost: 14_000, months: 1 },
    baler: { cost: 22_000, months: 1 },
    "bale-trailer": { cost: 16_000, months: 1 },
    tanker: { cost: 18_000, months: 1 },
    "water-tanker": { cost: 48_000, months: 1 },
    "feed-mixer": { cost: 24_000, months: 1 },
    "straw-blower": { cost: 14_000, months: 1 },
    "manure-spreader": { cost: 26_000, months: 1 },
    "livestock-trailer": { cost: 14_000, months: 1 },
};

/** Models that are not priced as their kind is: other sizes. */
const MODEL_PRICES: Record<string, Price> = {
    "Row-crop tractor": { cost: 110_000, months: 2 },
    "Row-crop tractor with loader": { cost: 122_000, months: 2 },
    "Tracked tractor": { cost: 320_000, months: 3 },
    "Small semi-truck": { cost: 75_000, months: 2 },
    "Large semi-truck": { cost: 120_000, months: 2 },
    "Long grain semi-trailer": { cost: 42_000, months: 1 },
    "Milk semi-trailer": { cost: 45_000, months: 1 },
    "Box semi-trailer": { cost: 32_000, months: 1 },
    "Medium combine": { cost: 240_000, months: 3 },
    "Large combine": { cost: 420_000, months: 4 },
    "Draper header": { cost: 65_000, months: 1 },
    "Seed drill 8 m": { cost: 105_000, months: 2 },
    "Seed drill 15 m": { cost: 180_000, months: 2 },
    "Six-furrow plough": { cost: 32_000, months: 1 },
    "Twelve-furrow plough": { cost: 85_000, months: 2 },
    "Stubble cultivator 6 m": { cost: 75_000, months: 2 },
    "Stubble cultivator 9 m": { cost: 120_000, months: 2 },
    "Disc harrow 6 m": { cost: 60_000, months: 2 },
    "Disc harrow 12 m": { cost: 135_000, months: 2 },
    "Seedbed cultivator 8 m": { cost: 45_000, months: 1 },
    "Seedbed cultivator 12 m": { cost: 110_000, months: 2 },
    "Fertilizer spreader 24 m": { cost: 24_000, months: 1 },
    "Fertilizer spreader 36 m": { cost: 70_000, months: 2 },
    "Field sprayer 24 m": { cost: 65_000, months: 2 },
    "Medium baler": { cost: 65_000, months: 2 },
    "Large baler": { cost: 160_000, months: 2 },
    "Self-loading bale trailer": { cost: 48_000, months: 1 },
    "Grain trailer 6 t": { cost: 8_000, months: 1 },
    "Grain trailer 18 t": { cost: 34_000, months: 1 },
    "Disc mower 2.1 m": { cost: 7_000, months: 1 },
    "Disc mower 8.7 m": { cost: 58_000, months: 2 },
    "Self-propelled sprayer 24 m": { cost: 190_000, months: 3 },
    "Self-propelled sprayer 48 m": { cost: 430_000, months: 4 },
    "Water tanker 8,000 L": { cost: 24_000, months: 1 },
    "Water tanker 24,000 L": { cost: 95_000, months: 2 },
    "Feed mixer wagon 5 t": { cost: 14_000, months: 1 },
    "Feed mixer wagon 16 t": { cost: 52_000, months: 2 },
    "Straw blower 2 t": { cost: 8_000, months: 1 },
    "Straw blower 8 t": { cost: 29_000, months: 1 },
    "Milk tanker 5,000 L": { cost: 10_000, months: 1 },
    "Milk tanker 18,000 L": { cost: 36_000, months: 1 },
    "Livestock trailer, 4 cattle": { cost: 7_500, months: 1 },
    "Livestock trailer, 18 cattle": { cost: 27_000, months: 1 },
    "Manure spreader 5,000 L": { cost: 14_000, months: 1 },
    "Manure spreader 18,000 L": { cost: 54_000, months: 2 },
};

/** Euros 1,000 L of water from the mains cost, and a sprinkler for a day that it runs. A pump's water is free. */
export const WATER_PRICE = 20;
export const SPRINKLER_DAY = 40;

/** What a vehicle or implement costs, and how long until it is delivered. */
export const vehiclePrice = ({ model, category }: { model: string; category: VehicleCategory }): Price => MODEL_PRICES[model] ?? VEHICLE_PRICES[category];

/** Euros a worker earns in a month. */
export const WAGES: Record<WorkerKind, number> = { permanent: 2_400, seasonal: 3_200 };
/** Months a seasonal worker is hired for. */
export const SEASONAL_TERM = 3;
/** Months of wages that a permanent worker is paid on being dismissed. */
export const NOTICE = 1;
/** Months without pay after which a worker leaves. */
export const UNPAID_LIMIT = 1;

const ROAD_COST: Record<RoadType, number> = { "dirt-path": 8, "dirt-road": 20, "asphalt-path": 35, "asphalt-road": 80 };
/** A road of `length` m. */
export const roadPrice = (type: RoadType, length: number): Price => ({ cost: Math.round(ROAD_COST[type] * length), months: 0.5 + length / 200 });

/** What a bridge costs whatever its length, and for each meter, by the road on it. */
const BRIDGE_COST: Record<RoadType, [fixed: number, meter: number]> = {
    "dirt-path": [10_000, 400],
    "dirt-road": [15_000, 550],
    "asphalt-path": [17_500, 700],
    "asphalt-road": [25_000, 1_100],
};
/** A bridge of `length` m: many times what road costs, and slow to build. */
export const bridgePrice = (type: RoadType, length: number): Price => ({ cost: Math.round(BRIDGE_COST[type][0] + BRIDGE_COST[type][1] * length), months: 2 + length / 25 });

/** Euros for a square meter of land that can be farmed, with average soil, and of land that can't. */
const LAND_COST = 1;
const ROUGH_COST = 0.1;
/** What `usable` of `area` m² of land with soil this fertile (0 to 100) is worth. */
export const landPrice = (usable: number, area: number, fertility: number): number =>
    Math.round((usable * LAND_COST * (0.5 + fertility / 120) + (area - usable) * ROUGH_COST) / 500) * 500;

/** Having the soil of `area` m² of land sampled, and how long the laboratory takes. */
export const samplePrice = (area: number): Price => ({ cost: Math.round((250 + area * 0.007) / 50) * 50, months: 7 / 30 });

const EARTH_COST = 4;
/** Moving `volume` m³ of earth: what is dug off plus what is filled in. */
export const earthworksPrice = (volume: number): Price => ({ cost: Math.round(EARTH_COST * volume), months: Math.min(6, 0.5 + volume / 3000) });

const SURFACE_COST: Record<Surface, number> = { asphalt: 20, gravel: 8, dirt: 3, grass: 2 };
export const areaPrice = (surface: Surface, area: number): Price => ({ cost: Math.round(SURFACE_COST[surface] * area), months: 0.5 });

const BARRIER_COST: Record<BarrierType, number> = { hedge: 15, "wood-fence": 12, "wire-fence": 6 };
export const barrierPrice = (type: BarrierType, length: number): Price => ({ cost: Math.round(BARRIER_COST[type] * length), months: 0.5 });
export const GATE_PRICE: Price = { cost: 300, months: 0.5 };

export const plantCost = (species: Species) => (species === "bush" || species === "flowering-bush" ? 30 : 80);
export const CLEAR_COST = 20;
export const PLANT_MONTHS = 0.25;

/** Euros a neighbour pays for a hectare of work on their field, done with small machines. Seed, fertilizer and herbicide are theirs. */
export const CONTRACT_RATES: Record<ContractWork, number> = { harvest: 1_800, sow: 2_000, plough: 3_200, cultivate: 2_000, fertilize: 700, spray: 700 };
/** What that is multiplied by for work that takes small, medium or large machines. */
export const CONTRACT_SIZES = [1, 1.15, 1.3] as const;
/** Euros for each meter from the farm to the field, one way. */
const CONTRACT_WAY = 0.4;
/** Share of the pay that is kept back when a contract isn't finished in time. */
export const CONTRACT_PENALTY = 0.1;
/** Least and most that a market pays over its price of the day for a crop contract, as a share of that. */
export const CROP_CONTRACT_EXTRA = [0.1, 0.25] as const;
/** Euros for work on `area` m² of a field `distance` meters away that takes machines of a size (0 to 2). */
export const contractPay = (work: ContractWork, area: number, size: number, distance: number): number =>
    Math.round(((area / 10_000) * CONTRACT_RATES[work] * CONTRACT_SIZES[size]! + distance * CONTRACT_WAY) / 10) * 10;
