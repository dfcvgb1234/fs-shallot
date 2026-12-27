import type { Berth } from "../fields/field-work";
import type { Good } from "../goods";
import type { Market, StoreDock } from "../structures";
import type { Cargo, Implement, Tractor, Truck } from "../vehicles";
import type { DockUser } from "./trips";

/** The work of ./goods, apart from it for what only has to know who is out with what. */

/** Where goods are taken: a store, or a market that buys them. */
export type Destination = StoreDock | Market;

type Stage = "hitching" | "fetching" | "loading" | "delivering" | "unloading" | "lowering" | "returning" | "parking";

/** One hauler's work: from a store to who asked for the goods, and home. */
export interface GoodsJob extends DockUser {
    vehicle: Truck | Tractor;
    /** what a tractor pulls */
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

export const GoodsHaul = { create: () => ({ jobs: [] as GoodsJob[], terrainVersion: -1 }) };
