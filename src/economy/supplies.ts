import type { Plugin, World } from "@dylanebert/shallot";
import { amountText, type Good, goodName } from "../goods";
import { Intake } from "../planning/intake";
import { DREGS, type Liquid, type LiquidTank, stores, Structures, StructuresPlugin, SupplyStore } from "../structures";
import { ClockPlugin } from "./clock";
import { worthHere } from "./difficulty";
import { earn, shortage, spend } from "./money";

/** Buying seed, fertilizer and herbicide for the stores that keep them: in stock and paid at once, at a price that only the difficulty changes. */

/** Share of what a store holds at which a good is bought by itself, and how much is bought then. */
export const AUTO_LOW = 0.1;
export const AUTO_AMOUNT = 0.2;

/** Euros an amount of a supply costs. */
export const supplyCost = (world: World, good: Good, amount: number): number => (world.resource(Intake).sandbox ? 0 : worthHere(world, good, amount));

/** Why so much of a good can't be bought for a store, or null. */
export function buyProblem(world: World, store: SupplyStore, good: Good, amount: number): string | null {
    if (store.construction !== null) return `The ${store.label.toLowerCase()} isn't finished yet`;
    if (!store.goods.includes(good)) return `This ${store.label.toLowerCase()} doesn't keep ${goodName(good)}`;
    if (!(amount > 0) || !Number.isFinite(amount)) return "Say how much to buy";
    const space = store.spaceFor(good);
    if (space < 1) return `The ${store.label.toLowerCase()} is full`;
    // A stock is shown in whole liters.
    if (amount > space + 1) return `Only ${amountText(good, Math.floor(space))} more fits`;
    return shortage(world, supplyCost(world, good, Math.min(amount, space)));
}

/** Buy an amount of a good for a store. Returns whether it could be. */
export function buySupply(world: World, store: SupplyStore, good: Good, amount: number): boolean {
    if (buyProblem(world, store, good, amount)) return false;
    const fits = Math.min(amount, store.spaceFor(good));
    if (!spend(world, supplyCost(world, good, fits))) return false;
    store.putIn(good, fits);
    return true;
}

/** How much a store buys by itself of a good at a time. */
export const autoAmount = (store: SupplyStore, good: Good): number => Math.min(store.capacityOf(good) * AUTO_AMOUNT, store.spaceFor(good));

/** Buy more of what is running low, in the stores that are to see to it themselves. */
export function autoBuy(world: World): void {
    for (const store of stores(world)) {
        if (!(store instanceof SupplyStore)) continue;
        for (const good of store.auto) if (store.stockOf(good) < store.capacityOf(good) * AUTO_LOW) buySupply(world, store, good, autoAmount(store, good));
    }
}

/** Say whether a store buys more of a good by itself when little is left. */
export function setAutoBuy(world: World, store: SupplyStore, good: Good, on: boolean): void {
    if (on) store.auto.add(good);
    else store.auto.delete(good);
    world.resource(Structures).version++;
}

/** Why a tank can't be set to another liquid, or null. */
export const liquidProblem = (tank: LiquidTank): string | null => (tank.stockOf(tank.liquid) > DREGS ? "It has to be empty to be set to something else" : null);

/** Set a tank to a liquid. It has to be empty; the last drops are paid back. */
export function setLiquid(world: World, tank: LiquidTank, liquid: Liquid): boolean {
    if (tank.liquid === liquid) return true;
    if (liquidProblem(tank)) return false;
    earn(world, supplyCost(world, tank.liquid, tank.takeOut(tank.liquid, DREGS)));
    tank.auto.clear();
    tank.liquid = liquid;
    world.resource(Structures).version++;
    return true;
}

export const SuppliesPlugin: Plugin = {
    name: "Supplies",
    dependencies: [ClockPlugin, StructuresPlugin],
    systems: [{ name: "Supplies/Buy", update: autoBuy }],
};
