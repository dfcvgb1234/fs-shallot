import { GRAINS } from "../fields/crop-types";
import { type Good, GOODS, lotOf, seedOf } from "../goods";

/** What each production makes of what, how fast, and what that costs. What the buildings cost is in ../economy/prices. */

export type ProductionKind = "seed-plant" | "grain-mill" | "dairy" | "spinnery" | "butcher";

/** One thing a production can make: `yields` of `out` from each liter, kg or animal of `good`. */
export interface Making {
    good: Good;
    out: Good;
    yields: number;
}

export interface Recipe {
    makes: readonly Making[];
    /** how much of its inputs it works up in a month, all together */
    rate: number;
    /** euros a month of work costs. It costs nothing while it stands still */
    cost: number;
    /** how much of each good it has room for */
    room: Partial<Record<Good, number>>;
}

/**
 * The reckoning, at usual prices and a year's grain of a middling farm (20 ha at 7,500 L each, so 150,000 L):
 *
 *     1,000 L wheat   €1,500 → 600 kg flour    €2,160, less €100 to run the mill:      €560 more, €84,000 a year
 *     1,000 L milk    €1,800 → 100 kg cheese   €2,800, less €200 to run the dairy:     €800 more
 *     1 kg wool           €8 → 0.6 kg cloth       €12, less €0.80 to run the spinnery: €3.20 more
 *     1 pig             €400 → 75 kg meat        €675, less €40 to run the butcher:    €235 more
 *     1,000 L wheat   €1,500 → 900 L seed that costs €4,050 to buy, less €200 to run the plant: €2,350 saved
 *
 * So a mill at €160,000 is paid back in two years, or three to four at a single market, whose price falls for all it is
 * sold. Seed made is about half the price of seed bought, but 20 ha only take 4,000 L of it: that saves €10,000 a year.
 */
export const RECIPES: Record<ProductionKind, Recipe> = {
    "seed-plant": {
        makes: GRAINS.map((grain) => ({ good: grain, out: seedOf(grain), yields: 0.9 })),
        rate: 2_000,
        cost: 400,
        room: Object.fromEntries(GRAINS.flatMap((grain) => [[grain, 6_000], [seedOf(grain), 6_000]])),
    },
    "grain-mill": {
        // Rye and oats are lighter, and lose more as bran and husks.
        makes: [
            { good: "wheat", out: "flour", yields: 0.6 },
            { good: "rye", out: "flour", yields: 0.5 },
            { good: "oats", out: "flour", yields: 0.42 },
        ],
        rate: 25_000,
        cost: 2_500,
        room: { wheat: 40_000, rye: 40_000, oats: 40_000, flour: 20_000 },
    },
    dairy: { makes: [{ good: "milk", out: "cheese", yields: 0.1 }], rate: 20_000, cost: 4_000, room: { milk: 24_000, cheese: 4_000 } },
    spinnery: { makes: [{ good: "wool", out: "cloth", yields: 0.6 }], rate: 1_000, cost: 800, room: { wool: 3_000, cloth: 2_000 } },
    butcher: { makes: [{ good: "pigs", out: "meat", yields: 75 }], rate: 60, cost: 2_400, room: { pigs: 60, meat: 6_000 } },
};

/** Euros a liter, kg or animal of a good is usually worth. */
const unitWorth = (good: Good): number => GOODS[good].price / lotOf(good);

/** Euros that working up a liter, kg or animal adds to its worth at usual prices, before running costs: those of a normal game, unless `worth` says what one is worth. */
export const gainOf = ({ good, out, yields }: Making, worth = unitWorth): number => yields * worth(out) - worth(good);
