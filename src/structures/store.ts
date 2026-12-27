import type { World } from "@dylanebert/shallot";
import { amountText, type Good, goodName, worthOf } from "../goods";
import { Structures } from ".";
import type { Dock } from "./dock";
import type { Structure } from "./structure";

/**
 * A building that keeps goods. A silo and a hay shelter are stores in their own way; `Storehouse` is one ready to
 * extend. What is in it is hauled by ../haul/goods, sold, and counted as the player's.
 */
export interface Store {
    /** what it can keep */
    readonly goods: readonly Good[];
    /** how much of a good is in it, to take out */
    stockOf(good: Good): number;
    /** how much of a good it holds at most */
    capacityOf(good: Good): number;
    /** whether a good may be fetched from it for elsewhere; without this, all it has. What a building uses up itself, it keeps */
    gives?(good: Good): boolean;
    /** how much more of a good goes in now */
    spaceFor(good: Good): number;
    /** Put some of a good in. Returns how much went in. */
    putIn(good: Good, amount: number): number;
    /** Take some of a good out. Returns how much there was of it: bales come out whole, so that can be a little more than asked. */
    takeOut(good: Good, amount: number): number;
}

/** A store that vehicles load and unload at. */
export type StoreDock = Dock & Store;

export const isStore = (structure: Structure): structure is StoreDock => "stockOf" in structure;

/** Every finished store of the player's. */
export const stores = (world: World): StoreDock[] => world.resource(Structures).list.filter((s): s is StoreDock => isStore(s) && !s.public && s.construction === null);

/** The finished stores with at least so much of a good in them to be fetched; by default any at all. */
export const storesWith = (world: World, good: Good, least = 1e-6): StoreDock[] => stores(world).filter((s) => s.goods.includes(good) && (s.gives?.(good) ?? true) && s.stockOf(good) >= least);

/** The finished stores with room for so much of a good; by default any at all. */
export const storesFor = (world: World, good: Good, least = 1e-6): StoreDock[] => stores(world).filter((s) => s.goods.includes(good) && s.spaceFor(good) >= least);

/** How much of a good there is in all the stores together. */
export const stockOf = (world: World, good: Good): number => stores(world).reduce((sum, s) => sum + (s.goods.includes(good) ? s.stockOf(good) : 0), 0);

/** What is in a store, for the player: "1,200 L of wheat seed and 300 L of rye seed", or null when it is empty. */
export function contentsText(store: Store): string | null {
    const all = store.goods.filter((good) => store.stockOf(good) >= 1).map((good) => `${amountText(good, store.stockOf(good))} of ${goodName(good)}`);
    return all.length ? [all.slice(0, -1).join(", "), all.at(-1)!].filter(Boolean).join(" and ") : null;
}

/** Euros what is in a store is usually worth. */
export const stockWorth = (store: Store): number => store.goods.reduce((sum, good) => sum + worthOf(good, store.stockOf(good)), 0);
