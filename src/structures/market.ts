import type { Color } from "../boxes";
import type { Grain } from "../fields/crop-types";
import { GOODS, MARKET_GOODS, type MarketGood } from "../goods";
import { GrainDock } from "./dock";
import { gableRoof, type StructurePart } from "./structure";

const WALL: Color = [0.86, 0.82, 0.7];
const BASE: Color = [0.42, 0.4, 0.37];
const ROOF: Color = [0.13, 0.3, 0.36];
const TRIM: Color = [0.95, 0.93, 0.88];
const GLASS: Color = [0.24, 0.33, 0.4];
const STEEL: Color = [0.58, 0.61, 0.63];
const GOLD: Color = [0.88, 0.66, 0.2];
const STRIPE: Color = [0.7, 0.16, 0.12];

/** How far, at most, a market's price falls for what it was just sold. */
export const MAX_GLUT = 0.4;

/** What a market was asked to buy: this much more (liters, kg or animals, see ../goods), or Infinity to go on for good. */
export interface SellOrder {
    left: number;
}

/** What a market pays for one good, and what it was asked to buy of it. How the price moves is in ../economy/market. */
export class GoodTrade {
    readonly good: MarketGood;
    /** euros per 1,000 L or kg, or for an animal, that it pays in a normal month: the usual price, until `setPrices` */
    base: number;
    /** share this month's price is above or below that, at its start and at its end */
    drift = 0;
    nextDrift = 0;
    /** share the price is down for what was sold here lately */
    glut = 0;
    order: SellOrder | null = null;
    /** how much was taken in and not paid for yet */
    unpaid = 0;
    /** how much was bought, and euros paid for them, in all */
    bought = 0;
    paid = 0;

    constructor(good: MarketGood) {
        this.good = good;
        this.base = GOODS[good].price;
    }
}

/**
 * A grain merchant. It buys what is tipped onto its grate, at its own price for each: that differs from
 * market to market, drifts from month to month, and falls for a while after a sale. It takes straw and hay in bales and other
 * goods off their vehicles as well.
 */
export class Market extends GrainDock {
    readonly kind = "market" as const;
    readonly label = "Market";
    readonly width = 18;
    readonly depth = 11;

    /** its business in each good it buys (`MARKET_GOODS`), apart from the others */
    readonly trade = Object.fromEntries(MARKET_GOODS.map((good) => [good, new GoodTrade(good)])) as Record<MarketGood, GoodTrade>;

    /** liters on the grate that it doesn't pay for as a sale: they came for a contract */
    settled = 0;

    /** Settle on its own prices, each within 20% of the usual one. */
    setPrices(random: () => number): void {
        for (const trade of Object.values(this.trade)) trade.base = GOODS[trade.good].price * (0.8 + random() * 0.4);
    }

    get room(): number {
        return Infinity;
    }

    accepts(): boolean {
        return true;
    }

    protected take(liters: number, crop: Grain): void {
        const settled = Math.min(this.settled, liters);
        this.settled -= settled;
        this.trade[crop].unpaid += liters - settled;
    }

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 5;
        const front = d / 2;
        const parts: StructurePart[] = [
            { offset: [0, -1, 0], size: [w + 0.6, 2, d + 0.6], color: BASE },
            { offset: [0, h / 2, 0], size: [w, h, d], color: WALL },
            { offset: [0, 0.4, 0], size: [w + 0.12, 0.8, d + 0.12], color: BASE },
            ...gableRoof({ width: w, depth: d, y: h, rise: 2.6, wall: WALL, roof: ROOF, eaves: 0.5 }),
            // The intake: a dark opening behind the grate, and the elevator tower that lifts the grain.
            { offset: [0, 1.7, front], size: [4.2, 3.4, 0.14], color: [0.1, 0.08, 0.07] },
            { offset: [-w / 2 + 2, 5.5, -d / 2 + 2], size: [2.6, 11, 2.6], color: STEEL },
            { offset: [-w / 2 + 2, 11, -d / 2 + 2], size: [3.4, 1.6, 3.4], color: ROOF, shape: "cone" },
            // The sign over it, with a golden sheaf.
            { offset: [0, 4.35, front + 0.12], size: [7.4, 1.15, 0.16], color: ROOF },
            { offset: [0, 4.35, front + 0.18], size: [7, 0.8, 0.14], color: TRIM },
            { offset: [0, 4.35, front + 0.26], size: [0.26, 0.6, 0.12], color: GOLD },
            ...this.grate(),
        ];
        for (const side of [-1, 1]) {
            parts.push(
                { offset: [side * 0.32, 4.4, front + 0.26], size: [0.2, 0.45, 0.12], color: GOLD },
                // The shop fronts either side.
                { offset: [side * 5.6, 1.5, front], size: [3.9, 2, 0.12], color: TRIM },
                { offset: [side * 5.6, 1.5, front], size: [3.6, 1.7, 0.2], color: GLASS },
            );
            // Striped awnings.
            for (let i = 0; i < 8; i++)
                parts.push({ offset: [side * 5.6 - 1.86 + i * 0.53, 2.85, front + 0.6], size: [0.53, 0.22, 1.3], color: i % 2 ? TRIM : STRIPE });
        }
        return parts;
    }
}
