import type { Plugin, World } from "@dylanebert/shallot";
import { ClockPlugin, gameDelta, MONTH } from "../economy/clock";
import { running, worthHere } from "../economy/difficulty";
import { MarketPlugin, markets } from "../economy/market";
import { Money, spend, spendable } from "../economy/money";
import { type Grain, isGrain } from "../fields/crop-types";
import { type Good, goodName, GOODS, type MarketGood } from "../goods";
import { carrierProblem, comingTo, GoodsHaul, GoodsHaulPlugin, type GoodsRequest, GoodsRequests, keptOf, requestProblem, sellProblem } from "../haul/goods";
import { fetchable, summed } from "../haul/goods-jobs";
import { nearest } from "../hitching";
import { Intake } from "../planning/intake";
import { finished, Market, type StoreDock, storesFor, storesWith, type Structure, Structures, StructuresPlugin } from "../structures";
import { SeedPlant } from "./buildings";
import { Production } from "./production";
import { gainOf } from "./recipes";

export * from "./buildings";
export * from "./production";
export * from "./recipes";

/**
 * Buildings that make one good of another. Each works while it is switched on, has something to work up and room for
 * what comes of it, and there is money to run it. Grain, milk and so on are fetched from the farm's stores for it.
 * Seed it makes is taken to a store for seed; the rest waits until a market is asked to buy it.
 */

/** Share of the room for an input that has to be empty before more is brought by itself, so nobody drives for a sack. */
const REFILL_AT = 1 / 4;
/** The least that is worth bringing by itself, and how much seed is worth taking away while more is made, as shares of the room for it. */
const LEAST_IN = 1 / 20;
const LEAST_OUT = 1 / 6;
const TINY = 1e-6;
/** Months of its running cost that have to be at hand for it to work. */
const AT_HAND = 1 / 30;

/** Every finished production. */
export const productions = (world: World): readonly Production[] => finished(world, isProduction);
const isProduction = (s: Structure): s is Production => s instanceof Production;

const changed = (world: World) => void world.resource(Structures).version++;

/** Euros a month of its work costs. */
export const runningCost = (world: World, production: Production): number => (world.resource(Intake).sandbox ? 0 : Math.round(running(world, production.recipe.cost)));

/** Why a production stands still, or null while it works. */
export type Standstill = "off" | "no-input" | "full" | "no-money";

export function standstill(world: World, production: Production): Standstill | null {
    if (!production.on) return "off";
    if (!production.waiting.length) return "no-input";
    if (!production.makeable.length) return "full";
    return affordable(world, production) > 0 ? null : "no-money";
}

/** Months of a production's work there is money for. */
function affordable(world: World, production: Production): number {
    const cost = runningCost(world, production);
    if (cost <= 0) return Infinity;
    // With cash for a month and more the credit line, which takes looking at the whole farm, doesn't matter.
    const cash = world.resource(Money).balance / cost - AT_HAND;
    return cash >= 1 ? cash : Math.max(0, spendable(world) / cost - AT_HAND);
}

/** Euros a month that all productions cost that work now. */
export const productionBill = (world: World): number => productions(world).reduce((sum, p) => sum + (standstill(world, p) ? 0 : runningCost(world, p)), 0);

/** Have every production work for some seconds of game time, and pay for the time it did. */
export function produce(world: World, seconds: number): void {
    if (seconds <= 0) return;
    for (const production of productions(world)) {
        dropAsked(world, production);
        if (!production.on || !production.makeable.length) continue;
        const months = production.work(Math.min(seconds / MONTH, affordable(world, production)));
        spend(world, runningCost(world, production) * months);
    }
}

/** What there is no more of isn't waited for: it would be fetched much later, when the player has long forgotten. */
function dropAsked(world: World, production: Production): void {
    for (const good of Object.keys(production.asked) as Good[])
        if (!production.inputs.includes(good) || (!storesWith(world, good, 1).length && comingTo(world, production, good) <= TINY)) delete production.asked[good];
}

/** How much a market was asked to buy of a good; 0 when it takes all there is. */
function orderedAt(market: Market, good: Good): number {
    const left = GOODS[good].sold ? (market.trade[good as MarketGood].order?.left ?? 0) : 0;
    return Number.isFinite(left) ? left : 0;
}
const ordered = (world: World, good: Good): number => markets(world).reduce((sum, market) => sum + orderedAt(market, good), 0);

/** How much of a good in the stores that give it nobody is coming for. */
function unclaimed(world: World, good: Good): number {
    const there = fetchable(world, good);
    const claims = world.resource(GoodsHaul).jobs.map((job) => {
        // Those for a market that was asked for an amount are in that order already.
        const inOrder = job.to instanceof Market && orderedAt(job.to, good) > 0;
        return job.good === good && job.from && job.to && !inOrder ? Math.max(0, job.amount - job.cargo.amount) : 0;
    });
    return Math.max(0, there - claims.reduce((sum, claim) => sum + claim, 0));
}

/** How much of a good in store may be taken for the farm's own use: nobody is coming for it, and no market is to buy that amount. */
export const freeStock = (world: World, good: Good): number => summed(world, `free ${good}`, () => Math.max(0, unclaimed(world, good) - ordered(world, good)));

/** How much of an input a production wants now, what is on its way included. */
function wanted(world: World, production: Production, good: Good): number {
    const room = production.spaceFor(good);
    const coming = comingTo(world, production, good);
    const asked = production.asked[good];
    if (asked !== undefined) return Math.max(coming, Math.min(room, asked));
    if (!production.on || production.unsupplied.has(good)) return 0;
    const all = production.capacityOf(good);
    // What was sold already stays for the market, and what the animals need for them.
    const more = room - coming < all * REFILL_AT ? 0 : Math.min(room - coming, summed(world, `unsold ${good}`, () => unclaimed(world, good) - ordered(world, good)) - keptOf(world, good));
    return coming + (more >= all * LEAST_IN ? more : 0);
}

/** The stores that seed of a crop can go to: not another plant. */
const seedStores = (world: World, seed: Good): StoreDock[] => storesFor(world, seed).filter((store) => !(store instanceof Production));

/** Seed that is ready, taken to the nearest store with room: a good load at a time, and the last of it when no more comes. */
function seedRequests(world: World, plant: SeedPlant): GoodsRequest[] {
    return plant.recipe.makes.flatMap(({ good, out }) => {
        const ready = plant.stockOf(out);
        if (ready <= TINY) return [];
        const stores = seedStores(world, out).map((to) => ({ to, coming: comingTo(world, to, out) }));
        const load = plant.capacityOf(out) * LEAST_OUT;
        const over = !plant.on || (plant.left(good) <= TINY && comingTo(world, plant, good) <= TINY);
        const open = stores.filter(({ to, coming }) => to.spaceFor(out) - coming >= Math.min(ready, load));
        const next = ready >= load || (over && ready >= 1) ? nearest(open.map(({ to }) => to), plant.position) : null;
        return stores
            .filter(({ to, coming }) => to === next || coming > 0)
            .map(({ to, coming }): GoodsRequest => ({ good: out, to, from: [plant], priority: 1, amount: to === next ? Math.min(to.spaceFor(out), coming + ready) : coming }));
    });
}

/** What all productions want brought and taken away. They go before markets that are to buy all there is; what the player asked for goes first. */
export function productionRequests(world: World): GoodsRequest[] {
    return productions(world).flatMap((production) => [
        ...production.inputs.flatMap((good): GoodsRequest[] => {
            const amount = wanted(world, production, good);
            const urgent = production.asked[good] === undefined ? { priority: 1 } : { priority: 2, least: 1 };
            return amount > TINY ? [{ good, to: production, amount, ...urgent }] : [];
        }),
        ...(production instanceof SeedPlant ? seedRequests(world, production) : []),
    ]);
}

export function setSwitched(world: World, production: Production, on: boolean): void {
    production.on = on;
    changed(world);
}

/** Have an input brought whenever there is room for it, or only when asked. */
export function setSupplied(world: World, production: Production, good: Good, on: boolean): void {
    if (on) production.unsupplied.delete(good);
    else production.unsupplied.add(good);
    changed(world);
}

/** Set the grain a seed plant takes. */
export function setTakes(world: World, plant: SeedPlant, grain: Grain): void {
    plant.takes = grain;
    changed(world);
}

const either = (goods: readonly Good[]): string => {
    const names = [...new Set(goods)].map(goodName);
    return names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names.join();
};
const noneText = (goods: readonly Good[]): string => `There ${goods.every((good) => GOODS[good].unit === "head") ? "are" : "is"} no ${either(goods)} in store`;

/** Why there is no use in asking for an input, or null. */
export function bringProblem(world: World, production: Production, good: Good): string | null {
    if (production.spaceFor(good) - comingTo(world, production, good) < 1) return "It is full, or will be with what is on the way";
    return carrierProblem(world, good) ?? (storesWith(world, good, 1).length ? null : noneText([good]));
}

/** Have an input brought until it is full, or there is no more in store. */
export function bring(world: World, production: Production, good: Good): boolean {
    if (!production.inputs.includes(good) || bringProblem(world, production, good)) return false;
    production.asked[good] = production.spaceFor(good);
    changed(world);
    return true;
}

/** Bring no more of what was asked for. What is on the road still comes. */
export function stopBringing(world: World, production: Production, good: Good): void {
    delete production.asked[good];
    changed(world);
}

/** What holds up the supply of a production, for the player, or null: said when it runs low, not when only one of several grains is missing. */
export function supplyProblem(world: World, production: Production): string | null {
    if (!production.on) return null;
    const goods = production.inputs.filter((good) => production.asked[good] !== undefined || !production.unsupplied.has(good));
    if (production.inputs.some((good) => comingTo(world, production, good) > 0)) return null;
    if (!goods.length) return production.waiting.length ? null : "Nothing is brought by itself: press Bring, or tick what to keep supplied";
    const low = goods.filter((good) => production.spaceFor(good) >= production.capacityOf(good) * REFILL_AT);
    if (!low.length || (goods.length > 1 && production.waiting.length > 0)) return null;
    const there = low.filter((good) => storesWith(world, good).length > 0);
    if (!there.length) return noneText(low);
    const free = there.filter((good) => wanted(world, production, good) > TINY);
    if (free.length) return requestProblem(world, { good: free[0]!, to: production, amount: production.spaceFor(free[0]!) });
    const sold = there.find((good) => ordered(world, good) > 0);
    if (sold) return `The ${goodName(sold)} in store is kept for a market's order`;
    const kept = there.find((good) => keptOf(world, good) > 0);
    return kept ? `The ${goodName(kept)} in store is kept for your animals` : `Waiting for more ${either(there)}: there is too little for a trip`;
}

/** What a production is doing, or why it stands still and what to do. */
export function statusText(world: World, production: Production): string {
    const { waiting, inputs, makeable } = production;
    const works = (makings: typeof waiting) => either(makings.map(({ out }) => out)).replace(" or ", " and ");
    switch (standstill(world, production)) {
        case null:
            return `Making ${works(makeable)}`;
        case "off":
            return "Switched off";
        case "no-input":
            return `Out of ${either(inputs)}`;
        case "no-money":
            return "No money to run it: it goes on when there is some";
        case "full": {
            const { out } = waiting[0]!;
            if (production instanceof SeedPlant) {
                const to = seedStores(world, out)[0];
                return `Full of ${goodName(out)}: ${to ? (requestProblem(world, { good: out, to, from: [production], amount: to.spaceFor(out) }) ?? "waiting for it to be fetched") : "there is no store with room for it"}`;
            }
            const market = markets(world).find((m) => m.trade[out as MarketGood].order);
            return `Full of ${goodName(out)}: ${market ? (sellProblem(world, market, out as MarketGood) ?? "waiting for it to be fetched") : "have a market buy it"}`;
        }
    }
}

/** Euros a month of work earns at usual prices with what is in it now, or else the first it takes in: what it adds to the worth of that, less its running cost. */
export function monthlyGain(world: World, production: Production): number {
    const { waiting, inputs, recipe } = production;
    const makes = waiting.length ? waiting : recipe.makes.filter(({ good }) => good === (inputs.find((g) => !production.unsupplied.has(g)) ?? inputs[0]));
    const amount = (good: Good) => (waiting.length ? production.left(good) : 1);
    const worth = (good: Good) => worthHere(world, good, 1);
    const total = makes.reduce((sum, { good }) => sum + amount(good), 0);
    return makes.reduce((sum, making) => sum + (recipe.rate * amount(making.good) * gainOf(making, worth)) / total, 0) - runningCost(world, production);
}

/** The inputs worth showing: what it takes in, and grain it still has from before that was changed. */
export const shownInputs = (production: Production): Good[] => production.recipe.makes.map(({ good }) => good).filter((good) => production.inputs.includes(good) || production.left(good) >= 1);
/** The products worth showing: of what it takes in, and what is still there. */
export const shownOutputs = (production: Production): Good[] => [
    ...new Set(production.recipe.makes.filter(({ good, out }) => shownInputs(production).includes(good) || production.stockOf(out) >= 1).map(({ out }) => out)),
];

/** Fill a production with what it takes in, for the console. Returns the goods. */
export function fillInputs(production: Production, only?: string): Good[] {
    const goods = production.inputs.filter((good) => only === undefined || good === only);
    if (!goods.length && production instanceof SeedPlant && only !== undefined && isGrain(only)) {
        production.takes = only;
        goods.push(only);
    }
    for (const good of goods) production.putIn(good, production.spaceFor(good));
    return goods;
}

export const ProductionPlugin: Plugin = {
    name: "Production",
    dependencies: [ClockPlugin, StructuresPlugin, MarketPlugin, GoodsHaulPlugin],
    initialize(world) {
        world.resource(GoodsRequests).push(productionRequests);
    },
    systems: [{ name: "Production/Work", update: (world) => produce(world, gameDelta(world)) }],
};
