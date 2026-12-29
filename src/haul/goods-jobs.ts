import type { World } from "@dylanebert/shallot";
import type { Berth } from "../fields/field-work";
import type { Good } from "../goods";
import { type LoadingPlace, type Market, type StoreDock, storesWith } from "../structures";
import type { Cargo, Implement, Puller, Truck } from "../vehicles";
import type { DockUser } from "./trips";

/** The work of ./goods, apart from it for what only has to know who is out with what. */

/** Where goods are taken: a store, or a market that buys them. */
export type Destination = StoreDock | Market;

type Stage = "hitching" | "fetching" | "loading" | "delivering" | "unloading" | "lowering" | "returning" | "parking";

/** One hauler's work: from a store to who asked for the goods, and home. */
export interface GoodsJob extends DockUser {
    vehicle: Truck | Puller;
    /** what a tractor or semi-truck pulls */
    trailer: Implement | null;
    cargo: Cargo;
    stage: Stage;
    /** the bay it is standing in, before it has set off */
    berth: Berth | null;
    /** what it fetches or brings, and to whom; null when it is done with that */
    good: Good;
    to: Destination | null;
    /** where it fetches it, and how much */
    from: StoreDock | null;
    amount: number;
    /** how much could have gone on or off by now, but hasn't */
    ready: number;
}

export const GoodsHaul = { create: () => ({ jobs: [] as GoodsJob[], terrainVersion: -1, /** seconds since work was last looked for */ sinceLook: Infinity }) };

const Counting = { create: () => ({ sums: null as Map<string, number> | null }) };

/** Do something that only looks at the farm, during which each sum (see `summed`) is worked out once. */
export function counting<T>(world: World, look: () => T): T {
    const state = world.resource(Counting);
    if (state.sums) return look();
    state.sums = new Map();
    try {
        return look();
    } finally {
        state.sums = null;
    }
}

/** A sum over the whole farm, by name: from before if it was asked for in the same count. */
export function summed(world: World, name: string, sum: () => number): number {
    const { sums } = world.resource(Counting);
    const known = sums?.get(name);
    if (known !== undefined) return known;
    const value = sum();
    sums?.set(name, value);
    return value;
}

/** How much of a good there is to be fetched in all the stores together. */
export const fetchable = (world: World, good: Good): number => summed(world, `stored ${good}`, () => storesWith(world, good).reduce((sum, store) => sum + store.stockOf(good), 0));

/** How much of a good in a store the haulers of goods are still to fetch. */
export const goodsClaimed = (world: World, store: unknown, good: Good): number =>
    world.resource(GoodsHaul).jobs.reduce((sum, job) => sum + (job.from === store && job.good === good && job.to ? Math.max(0, job.amount - job.cargo.amount) : 0), 0);

/** What the farm keeps of a good in its stores for itself, as feed for its animals: a market that is to buy all there is leaves that, and so does what works it up. Push your own in a plugin's `initialize`. */
export const KeptGoods = { create: () => [] as ((world: World, good: Good) => number)[] };
export const keptOf = (world: World, good: Good): number => summed(world, `kept ${good}`, () => world.resource(KeptGoods).reduce((sum, kept) => sum + kept(world, good), 0));

/** How much of what is in store for sale an order takes: one for an amount all of it, one for all there is leaves what is kept. */
export const saleable = (world: World, good: Good, order: number, there: number): number => (Number.isFinite(order) ? there : Math.max(0, there - keptOf(world, good)));
