import type { Plugin, World } from "@dylanebert/shallot";
import type { Crop } from "../fields/crop-types";
import { type GrainTrade, Market, MAX_GLUT, Structures, StructuresPlugin } from "../structures";
import { Clock, ClockPlugin, gameDelta, MONTH } from "./clock";
import { earn } from "./money";

/** Most a market's price drifts from its usual one, and how much of the way back it is pulled each month. */
export const MAX_DRIFT = 0.25;
const PULL = 0.35;
/** Most the drift changes by chance in a month. */
const WANDER = 0.12;
/** Liters that bring a price about two thirds of the way to its lowest. */
const GLUT_LITERS = 100_000;
/** Share of the glut that is left after a month without sales. */
const GLUT_LEFT = 0.75;

/** Euros a market pays for 1,000 L of a grain, or 1,000 kg of straw, `month` (0 to 1) through the month. */
export function marketPrice(trade: GrainTrade, month: number): number {
    const drift = trade.drift + (trade.nextDrift - trade.drift) * month;
    return trade.base * (1 + drift) * (1 - trade.glut);
}

export const priceNow = (world: World, trade: GrainTrade) => marketPrice(trade, (world.resource(Clock).elapsed / MONTH) % 1);

/** Where a month's drift goes from here: by chance, but the further out the more surely back. */
export function nextDrift(drift: number, random = Math.random): number {
    return Math.max(-MAX_DRIFT, Math.min(MAX_DRIFT, drift * (1 - PULL) + (random() * 2 - 1) * WANDER));
}

/** Sell a market liters at its price as it falls. Returns the euros. */
export function sellTo(trade: GrainTrade, liters: number, month: number): number {
    let euros = 0;
    // In small lots, so one big load and many small ones earn the same.
    for (let left = liters; left > 0; left -= 500) {
        const lot = Math.min(500, left);
        euros += (lot / 1000) * marketPrice(trade, month);
        trade.glut += (MAX_GLUT - trade.glut) * (1 - Math.exp(-lot / GLUT_LITERS));
    }
    trade.bought += liters;
    trade.paid += euros;
    return euros;
}

/** What the price is heading for: up, down, or about where it is. */
export function priceTrend(trade: GrainTrade): "rising" | "falling" | "steady" {
    const change = trade.nextDrift - trade.drift + trade.glut * (1 - GLUT_LEFT);
    return change > 0.015 ? "rising" : change < -0.015 ? "falling" : "steady";
}

export const markets = (world: World) => world.resource(Structures).list.filter((s): s is Market => s instanceof Market && s.construction === null);

export const Trade = { create: () => ({ month: 0 }) };

/** Move prices along by `seconds` of game time, and pay for what came in. */
export function advanceMarkets(world: World, seconds: number): void {
    const trade = world.resource(Trade);
    const now = world.resource(Clock).elapsed / MONTH;
    const list = markets(world).flatMap((market) => [...Object.values(market.trade), market.straw]);
    for (; trade.month < Math.floor(now); trade.month++)
        for (const good of list) {
            good.drift = good.nextDrift;
            good.nextDrift = nextDrift(good.drift);
        }
    for (const good of list) {
        good.glut *= GLUT_LEFT ** (seconds / MONTH);
        if (good.unpaid <= 0) continue;
        earn(world, sellTo(good, good.unpaid, now % 1));
        good.unpaid = 0;
    }
}

/** Ask a market to buy `liters` more of a grain; Infinity to keep selling, 0 to stop. Loads on the road are still sold. */
export function setSellOrder(world: World, market: Market, crop: Crop, liters: number): void {
    order(world, market.trade[crop], liters);
}

/** Ask a market to buy `kg` more of straw, like `setSellOrder`. */
export function setStrawOrder(world: World, market: Market, kg: number): void {
    order(world, market.straw, kg);
}

function order(world: World, trade: GrainTrade, amount: number): void {
    trade.order = amount > 0 ? { left: amount } : null;
    world.resource(Structures).version++;
}

export const MarketPlugin: Plugin = {
    name: "Market",
    dependencies: [ClockPlugin, StructuresPlugin],
    systems: [{ name: "Market/Trade", update: (world) => advanceMarkets(world, gameDelta(world)) }],
};
