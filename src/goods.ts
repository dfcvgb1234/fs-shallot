import type { Color } from "./boxes";
import { type Crop, CROP_TYPES, CROPS, type Grain, GRAINS } from "./fields/crop-types";

/** Everything that is stored, hauled, bought or sold. Grains go by the name of their crop, and seed by "wheat-seed" and so on. */

export type Seed = `${Crop}-seed`;
export type Good =
    | Grain
    | Seed
    | "straw"
    | "hay"
    | "milk"
    | "wool"
    | "flour"
    | "cheese"
    | "cloth"
    | "meat"
    | "pigs"
    | "cattle"
    | "sheep"
    | "manure"
    | "water"
    | "solid-fertilizer"
    | "liquid-fertilizer"
    | "herbicide";

/** What markets buy. */
export type MarketGood = Exclude<Good, Seed | "manure" | "water" | "solid-fertilizer" | "liquid-fertilizer" | "herbicide">;

/** How a good is carried, which says what vehicle takes it. */
export type Carried = "bulk" | "liquid" | "pallet" | "bale" | "livestock";

export interface GoodType {
    /** on its own, e.g. "Wheat seed" */
    name: string;
    /** what amounts of it are in: liters, kilograms, or animals */
    unit: "L" | "kg" | "head";
    /** euros 1,000 L or kg, or one animal, is usually worth; 0 for what costs nothing */
    price: number;
    /** whether markets buy it */
    sold: boolean;
    carried: Carried;
    /** sRGB 0–1 */
    color: Color;
}

/** Liters that go on a square meter. The prices of supplies follow from what a field of each has always cost. */
export const SEED_RATE = 0.02;
export const SPREAD_RATE = { solid: 0.04, liquid: 0.025, herbicide: 0.02, manure: 0.6 } as const;

const grains = Object.fromEntries(
    GRAINS.map((grain): [Grain, GoodType] => {
        const { grain: name, price, kernels } = CROP_TYPES[grain];
        return [grain, { name: name[0]!.toUpperCase() + name.slice(1), unit: "L", price, sold: true, carried: "bulk", color: kernels }];
    }),
) as Record<Grain, GoodType>;

export const seedOf = (crop: Crop): Seed => `${crop}-seed`;

const seeds = Object.fromEntries(
    CROPS.map((crop): [Seed, GoodType] => {
        const { grain, seed, kernels } = CROP_TYPES[crop];
        const name = grain === "oats" ? "oat" : grain;
        return [seedOf(crop), { name: `${name[0]!.toUpperCase()}${name.slice(1)} seed`, unit: "L", price: Math.round((seed / SEED_RATE) * 1000), sold: false, carried: "bulk", color: kernels }];
    }),
) as Record<Seed, GoodType>;

export const GOODS: Record<Good, GoodType> = {
    ...grains,
    straw: { name: "Straw", unit: "kg", price: 600, sold: true, carried: "bale", color: [0.8, 0.62, 0.27] },
    hay: { name: "Hay", unit: "kg", price: 750, sold: true, carried: "bale", color: [0.52, 0.56, 0.26] },
    milk: { name: "Milk", unit: "L", price: 1800, sold: true, carried: "liquid", color: [0.96, 0.95, 0.9] },
    wool: { name: "Wool", unit: "kg", price: 8000, sold: true, carried: "pallet", color: [0.9, 0.87, 0.78] },
    flour: { name: "Flour", unit: "kg", price: 3600, sold: true, carried: "pallet", color: [0.88, 0.84, 0.74] },
    cheese: { name: "Cheese", unit: "kg", price: 28_000, sold: true, carried: "pallet", color: [0.93, 0.74, 0.26] },
    cloth: { name: "Cloth", unit: "kg", price: 20_000, sold: true, carried: "pallet", color: [0.32, 0.42, 0.62] },
    meat: { name: "Meat", unit: "kg", price: 9000, sold: true, carried: "pallet", color: [0.7, 0.28, 0.25] },
    pigs: { name: "Pigs", unit: "head", price: 400, sold: true, carried: "livestock", color: [0.86, 0.6, 0.55] },
    cattle: { name: "Cattle", unit: "head", price: 1500, sold: true, carried: "livestock", color: [0.35, 0.22, 0.15] },
    sheep: { name: "Sheep", unit: "head", price: 250, sold: true, carried: "livestock", color: [0.88, 0.85, 0.78] },
    manure: { name: "Manure", unit: "L", price: 0, sold: false, carried: "bulk", color: [0.27, 0.19, 0.11] },
    water: { name: "Water", unit: "L", price: 0, sold: false, carried: "liquid", color: [0.45, 0.62, 0.75] },
    ...seeds,
    "solid-fertilizer": { name: "Solid fertilizer", unit: "L", price: 1000, sold: false, carried: "bulk", color: [0.9, 0.89, 0.84] },
    "liquid-fertilizer": { name: "Liquid fertilizer", unit: "L", price: 2200, sold: false, carried: "liquid", color: [0.8, 0.72, 0.35] },
    herbicide: { name: "Herbicide", unit: "L", price: 1250, sold: false, carried: "liquid", color: [0.75, 0.85, 0.7] },
};

export const ALL_GOODS = Object.keys(GOODS) as Good[];
/** What markets buy, in the order their cards list it: grain first, then straw. */
export const MARKET_GOODS = ALL_GOODS.filter((good): good is MarketGood => GOODS[good].sold);

/** How much of a good its price is for: 1,000 L or kg, or one animal. */
export const lotOf = (good: Good): number => (GOODS[good].unit === "head" ? 1 : 1000);
/** Euros an amount of a good is usually worth. */
export const worthOf = (good: Good, amount: number): number => (amount / lotOf(good)) * GOODS[good].price;

/** A good's name in the middle of a sentence: "wheat seed". */
export const goodName = (good: Good): string => GOODS[good].name.toLowerCase();
/** "1,200 kg" */
export const amountText = (good: Good, amount: number): string => `${Math.round(amount).toLocaleString("en")} ${GOODS[good].unit}`;
