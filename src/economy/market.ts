import type { Plugin, World } from "@dylanebert/shallot";
import { isGrain } from "../fields/crop-types";
import { isBaleGood } from "../bales/stack";
import { GOODS, lotOf, type MarketGood } from "../goods";
import { chance } from "../sim/chance";
import { dregsOf, finished, type GoodTrade, Market, MAX_GLUT, type Structure, Structures, StructuresPlugin } from "../structures";
import { Clock, ClockPlugin, gameDelta, MONTH } from "./clock";
import { Difficulty } from "./difficulty";
import { earn } from "./money";

/** Most a market's price drifts from its usual one, and how much of the way back it is pulled each month. */
export const MAX_DRIFT = 0.25;
const PULL = 0.35;
/** Most the drift changes by chance in a month. */
const WANDER = 0.12;
/** How much of a good brings its price about two thirds of the way to its lowest: of grain, straw and hay 100,000 L or kg, of others what is worth as many euros. */
const GLUT_AMOUNT = 100_000;
const GLUT_WORTH = 130_000;
const glutOf = (good: MarketGood): number => (isGrain(good) || isBaleGood(good) ? GLUT_AMOUNT : (GLUT_WORTH / GOODS[good].price) * lotOf(good));
/** Share of the glut that is left after a month without sales. */
const GLUT_LEFT = 0.75;

/** Euros a market pays in a normal game for 1,000 L or kg of a good, or for an animal, `month` (0 to 1) through the month. */
export function marketPrice(trade: GoodTrade, month: number): number {
    const drift = trade.drift + (trade.nextDrift - trade.drift) * month;
    return trade.base * (1 + drift) * (1 - trade.glut);
}

/** What it pays now in this game. */
export const priceNow = (world: World, trade: GoodTrade) => marketPrice(trade, (world.resource(Clock).elapsed / MONTH) % 1) * world.resource(Difficulty).paid;

/** Where a month's drift goes from here: by chance, but the further out the more surely back. */
export function nextDrift(drift: number, random: () => number): number {
    return Math.max(-MAX_DRIFT, Math.min(MAX_DRIFT, drift * (1 - PULL) + (random() * 2 - 1) * WANDER));
}

/** Sell a market an amount of a good at its price as it falls, `paid` times that of a normal game. Returns the euros. */
export function sellTo(trade: GoodTrade, amount: number, month: number, paid = 1): number {
    let euros = 0;
    const [glut, per] = [glutOf(trade.good), lotOf(trade.good)];
    // In small lots, so one big load and many small ones earn the same.
    const most = glut / 200;
    for (let left = amount; left > 0; left -= most) {
        const lot = Math.min(most, left);
        euros += (lot / per) * marketPrice(trade, month);
        trade.glut += (MAX_GLUT - trade.glut) * (1 - Math.exp(-lot / glut));
    }
    euros *= paid;
    trade.bought += amount;
    trade.paid += euros;
    return euros;
}

/** What the price is heading for: up, down, or about where it is. */
export function priceTrend(trade: GoodTrade): "rising" | "falling" | "steady" {
    const change = trade.nextDrift - trade.drift + trade.glut * (1 - GLUT_LEFT);
    return change > 0.015 ? "rising" : change < -0.015 ? "falling" : "steady";
}

export const markets = (world: World): readonly Market[] => finished(world, isMarket);
const isMarket = (s: Structure): s is Market => s instanceof Market;

export const Trade = { create: () => ({ month: 0 }) };

/** Take an amount of a good off a vehicle, and off the order for it: one that is filled is done with. It is paid for at the next `advanceMarkets`. */
export function deliverTo(market: Market, good: MarketGood, amount: number): void {
    const trade = market.trade[good];
    trade.unpaid += amount;
    if (!trade.order) return;
    trade.order.left -= amount;
    if (trade.order.left <= dregsOf(good)) trade.order = null;
}

/** Move prices along by `seconds` of game time, and pay for what came in. */
export function advanceMarkets(world: World, seconds: number): void {
    const trade = world.resource(Trade);
    const now = world.resource(Clock).elapsed / MONTH;
    const { paid } = world.resource(Difficulty);
    const list = markets(world).flatMap((market) => Object.values(market.trade));
    for (; trade.month < Math.floor(now); trade.month++)
        for (const good of list) {
            good.drift = good.nextDrift;
            good.nextDrift = nextDrift(good.drift, chance(world, "market"));
        }
    for (const good of list) {
        good.glut *= GLUT_LEFT ** (seconds / MONTH);
        if (good.unpaid <= 0) continue;
        earn(world, sellTo(good, good.unpaid, now % 1, paid));
        good.unpaid = 0;
    }
}

/** Ask a market to buy so much more of a good; Infinity to keep selling, 0 to stop. Loads on the road are still sold. */
export function setSellOrder(world: World, market: Market, good: MarketGood, amount: number): void {
    market.trade[good].order = amount > 0 ? { left: amount } : null;
    world.resource(Structures).version++;
}

export const MarketPlugin: Plugin = {
    name: "Market",
    dependencies: [ClockPlugin, StructuresPlugin],
    systems: [{ name: "Market/Trade", update: (world) => advanceMarkets(world, gameDelta(world)) }],
};
