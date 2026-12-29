import type { World } from "@dylanebert/shallot";
import { worthHere } from "../economy/difficulty";
import { amountText, type Good, goodName, GOODS } from "../goods";
import { finished } from "./finished";
import type { BarnUse } from "../vehicles/hold";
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
    /** what kind of wagon alone may bring a good, or null for any vehicle; without this, any brings all of them */
    broughtBy?(good: Good): BarnUse | null;
    /** how much of a good there is with what can't be fetched counted too, such as animals that live there; without this, what is in stock */
    totalOf?(good: Good): number;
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
export const stores = (world: World): readonly StoreDock[] => finished(world, isOwnStore);
const isOwnStore = (structure: Structure): structure is StoreDock => isStore(structure) && !structure.public;

/** What tells the stores that a good can be fetched from, whatever is in them now; one for each good, for `finished` to know it by. */
const givers = new Map<Good, (structure: Structure) => structure is StoreDock>();
function giverOf(good: Good) {
    let known = givers.get(good);
    if (!known) givers.set(good, (known = (s): s is StoreDock => isOwnStore(s) && s.goods.includes(good) && (s.gives?.(good) ?? true)));
    return known;
}

/** The finished stores with at least so much of a good in them to be fetched; by default any at all. */
export const storesWith = (world: World, good: Good, least = 1e-6): StoreDock[] => finished(world, giverOf(good)).filter((s) => s.stockOf(good) >= least);

/** The finished stores with room for so much of a good; by default any at all. */
export const storesFor = (world: World, good: Good, least = 1e-6): StoreDock[] => stores(world).filter((s) => s.goods.includes(good) && s.spaceFor(good) >= least);

/** How much of a good there is in all the stores together. */
export const stockOf = (world: World, good: Good): number => stores(world).reduce((sum, s) => sum + (s.goods.includes(good) ? s.stockOf(good) : 0), 0);

/** What only tells what is in store. */
type Contents = Pick<Store, "goods" | "stockOf" | "totalOf">;

/** What is in a building, all of its sections together, or null when it keeps nothing. */
export function contentsOf(structure: Structure): Contents | null {
    if (isStore(structure)) return structure;
    const inside = structure.sections.filter(isStore);
    if (!inside.length) return null;
    return { goods: [...new Set(inside.flatMap((store) => store.goods))], stockOf: (good) => inside.reduce((sum, store) => sum + totalOf(store, good), 0) };
}

const totalOf = (store: Contents, good: Good): number => store.totalOf?.(good) ?? store.stockOf(good);

/** What is in a store, for the player: "1,200 L of wheat seed and 300 L of rye seed", or null when it is empty. */
export function contentsText(store: Contents): string | null {
    const all = store.goods.filter((good) => totalOf(store, good) >= 1).map((good) => (GOODS[good].unit === "head" ? `${Math.floor(totalOf(store, good))} ${goodName(good)}` : `${amountText(good, totalOf(store, good))} of ${goodName(good)}`));
    return all.length ? [all.slice(0, -1).join(", "), all.at(-1)!].filter(Boolean).join(" and ") : null;
}

/** Euros what is in a store is usually worth. */
export const stockWorth = (world: World, store: Contents): number => store.goods.reduce((sum, good) => sum + worthHere(world, good, totalOf(store, good)), 0);
