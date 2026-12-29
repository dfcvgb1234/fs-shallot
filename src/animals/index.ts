import type { Plugin, World } from "@dylanebert/shallot";
import { ClockPlugin, gameDelta, MONTH } from "../economy/clock";
import { worthHere } from "../economy/difficulty";
import { MarketPlugin, markets, priceNow, setSellOrder } from "../economy/market";
import { earn, shortage, spend } from "../economy/money";
import { amountText, type Good, goodName, GOODS, type MarketGood } from "../goods";
import { carrierProblem, comingTo, GoodsHaul, GoodsHaulPlugin, type GoodsRequest, GoodsRequests, KeptGoods, requestProblem, sellProblem } from "../haul/goods";
import { fetchable } from "../haul/goods-jobs";
import { distance } from "../hitching";
import { Intake } from "../planning/intake";
import { freeStock } from "../production";
import { finished, Market, storesWith, type Structure, Structures, StructuresPlugin } from "../structures";
import { AnimalBarn, MANURE_REACH } from "./barn";
import { ManureStore } from "./buildings";
import { AT_ONCE, BREEDS_FROM, CARE, givingAt } from "./herds";

export * from "./barn";
export * from "./buildings";
export * from "./herds";

/**
 * Animals: they live in a barn, eat, are bedded down, and give milk, wool or grown pigs as well as they are kept. Feed and
 * straw are fetched from the farm's stores by the wagons for it, manure goes to a manure store near by, and what they give
 * waits for a market or a production to take it. They never die: badly kept, they give nothing.
 */

/** Seconds of game time that the animals live on at a time, so that it makes no difference how long the steps are. */
const TICK = 5;
/** Share of the room for feed or straw that has to be empty before more is brought, and the least that is worth bringing. */
const REFILL_AT = 1 / 4;
const LEAST_IN = 1 / 20;
/** kg or liters that are worth bringing to a barn that has next to nothing left: a bale. */
const LAST_BIT = 250;
const TINY = 1e-6;

export const AnimalClock = { create: () => ({ due: 0 }) };

/** Every finished barn for animals. */
export const animalBarns = (world: World): readonly AnimalBarn[] => finished(world, isAnimalBarn);
const isAnimalBarn = (s: Structure): s is AnimalBarn => s instanceof AnimalBarn;

/** Every finished manure store. */
export const manureStores = (world: World): readonly ManureStore[] => finished(world, isManureStore);
const isManureStore = (s: Structure): s is ManureStore => s instanceof ManureStore;

/** The manure stores near enough to a barn, the nearest first. */
export const manureStoresNear = (world: World, barn: AnimalBarn): ManureStore[] =>
    manureStores(world)
        .filter((store) => distance(store.position, barn.position) <= MANURE_REACH)
        .sort((a, b) => distance(a.position, barn.position) - distance(b.position, barn.position));

const changed = (world: World) => void world.resource(Structures).version++;

/** Let all animals live for some seconds of game time, and their manure go where there is a store for it. */
export function keepAnimals(world: World, seconds: number): void {
    const clock = world.resource(AnimalClock);
    clock.due += seconds;
    const { sandbox } = world.resource(Intake);
    const barns = animalBarns(world);
    for (; clock.due >= TICK - TINY; clock.due -= TICK)
        for (const barn of barns) {
            const { herd } = barn;
            barn.live(TICK / MONTH, sandbox);
            for (const store of manureStoresNear(world, barn)) barn.manure -= store.putIn("manure", barn.manure);
            if (barn.herd !== herd) changed(world);
        }
}

/** The least of a feed, or straw, that is worth bringing to a barn now. */
function leastIn(barn: AnimalBarn, goods: readonly Good[]): number {
    const all = barn.capacityOf(goods[0]!);
    const least = all * LEAST_IN;
    return all - barn.spaceFor(goods[0]!) < least ? Math.min(least, LAST_BIT) : least;
}

/** Feed of the kinds that may be brought to a barn, or straw: what is wanted now, what is on its way included. */
function wants(world: World, barn: AnimalBarn, goods: readonly Good[]): GoodsRequest[] {
    const coming = goods.map((good) => comingTo(world, barn, good));
    const all = barn.capacityOf(goods[0]!);
    const room = barn.spaceFor(goods[0]!) - coming.reduce((sum, amount) => sum + amount, 0);
    // What there is least of for its room goes first, so that a farm with few workers sees to feed and straw by turns.
    const priority = 3 + barn.spaceFor(goods[0]!) / all;
    // One kind at a time: the cheapest that there is enough of.
    const there = (good: Good) => Math.min(room, freeStock(world, good));
    const next = barn.herd && room >= all * REFILL_AT ? brought(barn, goods).filter((good) => there(good) >= leastIn(barn, goods)).sort(byPrice)[0] : undefined;
    return goods.flatMap((good, i): GoodsRequest[] => {
        const amount = coming[i]! + (good === next ? there(good) : 0);
        return amount > TINY ? [{ good, to: barn, amount, priority }] : [];
    });
}

/**
 * What is kept of a good in the farm's stores for its animals: enough to fill their barns once more, by how full those are
 * of animals. A market that is to buy all there is leaves it, and so do productions; an order for an amount goes first.
 */
export function keptForAnimals(world: World, good: Good): number {
    if (world.resource(Intake).sandbox) return 0;
    const left = new Map<Good, number>();
    let kept = 0;
    for (const barn of animalBarns(world))
        for (const goods of [barn.type.feeds, ["straw"] as const]) {
            if (!goods.includes(good as never)) continue;
            let need = (barn.capacityOf(goods[0]!) * barn.herd) / barn.type.places;
            for (const kind of brought(barn, goods).sort(byPrice)) {
                const there = left.get(kind) ?? fetchable(world, kind);
                const share = Math.min(need, there);
                left.set(kind, there - share);
                need -= share;
                if (kind === good) kept += share;
            }
        }
    return kept;
}

const byPrice = (a: Good, b: Good) => GOODS[a].price - GOODS[b].price;
const brought = (barn: AnimalBarn, goods: readonly Good[]) => goods.filter((good) => !barn.unsupplied.has(good));

/** What all barns want brought. Animals go before productions and markets. */
export const animalRequests = (world: World): GoodsRequest[] => (world.resource(Intake).sandbox ? [] : animalBarns(world).flatMap((barn) => [...wants(world, barn, barn.type.feeds), ...wants(world, barn, ["straw"])]));

/** Have a feed or straw brought to a barn by itself, or not. */
export function setBrought(world: World, barn: AnimalBarn, good: Good, on: boolean): void {
    if (on) barn.unsupplied.delete(good);
    else barn.unsupplied.add(good);
    changed(world);
}

const either = (goods: readonly Good[]): string => (goods.length > 1 ? `${goods.slice(0, -1).map(goodName).join(", ")} or ${goodName(goods.at(-1)!)}` : goods.map(goodName).join());

/** What holds up the feed or the straw of a barn, for the player, or null: said once there is room for more. */
function shortOf(world: World, barn: AnimalBarn, goods: readonly Good[]): string | null {
    if (barn.spaceFor(goods[0]!) < barn.capacityOf(goods[0]!) * REFILL_AT || goods.some((good) => comingTo(world, barn, good) > 0)) return null;
    const ticked = brought(barn, goods);
    if (!ticked.length) return `No ${either(goods)} is brought: tick it under Supply`;
    const wagon = carrierProblem(world, ticked[0]!, barn.broughtBy(ticked[0]!));
    if (wagon) return wagon;
    const there = ticked.filter((good) => storesWith(world, good, 1).length > 0);
    if (!there.length) return `There is no ${either(ticked)} in store`;
    const request = wants(world, barn, goods)[0];
    if (request) return requestProblem(world, request);
    if (there.every((good) => storesWith(world, good).reduce((sum, store) => sum + store.stockOf(good), 0) < leastIn(barn, goods))) return `There is too little ${either(there)} in store`;
    return `There is too little ${either(there)} in store that isn't kept for a market's order`;
}

/** One thing the animals need: whether they have it, and what the player can do about it. */
export interface Need {
    label: string;
    /** share of their care that it makes up */
    share: number;
    met: boolean;
    problem: string | null;
}

/** What makes up the care of a barn's animals now. */
export function needs(world: World, barn: AnimalBarn): Need[] {
    const { sandbox } = world.resource(Intake);
    const { feeds } = barn.type;
    const near = manureStoresNear(world, barn);
    const clean = barn.manureSpace > TINY;
    const piling = barn.manure >= barn.type.manureRoom / 2;
    const manure = !piling ? null : near.length ? "The manure store is full: have it spread on a field" : `Manure is piling up: build a manure store within ${MANURE_REACH} m`;
    return [
        { label: "Fed", share: CARE.fed, met: sandbox || barn.feed > TINY, problem: sandbox ? null : shortOf(world, barn, feeds) },
        { label: "Bedded down", share: CARE.bedded, met: sandbox || barn.stockOf("straw") > TINY, problem: sandbox ? null : shortOf(world, barn, ["straw"]) },
        { label: "Clean", share: CARE.clean, met: sandbox || clean, problem: sandbox ? null : manure },
    ];
}

/** How a barn is doing, in a line. */
export function barnStatus(world: World, barn: AnimalBarn): string {
    const { product, gives } = barn.type;
    if (!barn.herd) return "Empty: buy some animals";
    if (barn.full) {
        const market = markets(world).find((m) => m.trade[product as MarketGood].order);
        return `Full of ${goodName(product)}: ${market ? (sellProblem(world, market, product as MarketGood) ?? "waiting for it to be fetched") : "have a market buy it"}`;
    }
    const share = givingAt(barn.care);
    if (share <= 0) return `Too badly kept to give any ${goodName(product)}`;
    return product === barn.animal ? `Raising about ${Math.round(barn.herd * gives * share)} ${goodName(product)} a month` : `Giving about ${amountText(product, barn.herd * gives * share)} of ${goodName(product)} a month`;
}

/** Why no young are born, for the player, or null while they breed. */
export function breedingProblem(barn: AnimalBarn): string | null {
    if (barn.herd < 2) return "It takes two animals";
    if (!barn.places) return "All places are taken";
    return barn.care < BREEDS_FROM ? `Only when care is ${Math.round(BREEDS_FROM * 100)}% or more` : null;
}

/** Euros a month a barn's animals earn at usual prices as they are kept now: what they give, less feed and straw. */
export function monthlyWorth(world: World, barn: AnimalBarn): number {
    const { feeds, eats, straw, product, gives } = barn.type;
    const feed = feeds.find((good) => barn.stockOf(good) > TINY) ?? [...feeds].sort(byPrice)[0]!;
    return barn.herd * (worthHere(world, product, gives * givingAt(barn.care)) - worthHere(world, feed, eats) - worthHere(world, "straw", straw));
}

/** Euros an amount of a barn's animals costs to buy. */
export const buyCost = (world: World, barn: AnimalBarn, count: number): number => (world.resource(Intake).sandbox ? 0 : worthHere(world, barn.animal, count));

/** Why so many animals can't be bought, or null. */
export function buyProblem(world: World, barn: AnimalBarn, count: number): string | null {
    if (barn.construction !== null) return "It isn't finished yet";
    if (count < 1 || count > barn.places) return barn.places ? `There are only ${barn.places} places left` : "All places are taken";
    return shortage(world, buyCost(world, barn, count));
}

/** Buy animals: they are there at once. */
export function buyAnimals(world: World, barn: AnimalBarn, count: number): boolean {
    if (buyProblem(world, barn, count) !== null || !spend(world, buyCost(world, barn, count))) return false;
    barn.herd += count;
    changed(world);
    return true;
}

/** Animals in a barn's pen that no market is to buy yet. Orders are for those of any barn, and for those already on their way. */
function unsold(world: World, barn: AnimalBarn): number {
    const { animal } = barn;
    const orders = markets(world).reduce((sum, market) => sum + (market.trade[animal].order?.left ?? 0), 0);
    const sent = world.resource(GoodsHaul).jobs.reduce((sum, { to, cargo }) => sum + (to instanceof Market && cargo.good === animal ? cargo.amount : 0), 0);
    const penned = animalBarns(world).reduce((sum, other) => sum + (other.animal === animal ? other.penned : 0), 0);
    return Math.min(barn.penned, Math.max(0, penned + sent - orders));
}

/** The market that pays most for a barn's animals now, or null. */
const bestMarket = (world: World, barn: AnimalBarn): Market | null =>
    markets(world).reduce<Market | null>((best, market) => (!best || priceNow(world, market.trade[barn.animal]) > priceNow(world, best.trade[barn.animal]) ? market : best), null);

/** How many animals could be sent to market now: those in the pen that aren't sold yet, and as many more as go in it. */
export const sendable = (world: World, barn: AnimalBarn): number => unsold(world, barn) + Math.min(barn.herd, barn.spaceFor(barn.animal));

/** Why so many animals can't be sent to a market, or null. */
export function sendProblem(world: World, barn: AnimalBarn, count: number): string | null {
    if (!bestMarket(world, barn)) return "There is no market";
    if (count < 1 || count > sendable(world, barn)) return barn.herd && !barn.spaceFor(barn.animal) ? "The pen is full" : "There aren't that many";
    return null;
}

/** Pick animals out for the market that pays most now. They stand in the pen until a livestock trailer fetches them. */
export function sendToMarket(world: World, barn: AnimalBarn, count: number): boolean {
    if (sendProblem(world, barn, count) !== null) return false;
    const market = bestMarket(world, barn)!;
    const picked = Math.max(0, count - unsold(world, barn));
    barn.herd -= barn.putIn(barn.animal, picked);
    setSellOrder(world, market, barn.animal, (market.trade[barn.animal].order?.left ?? 0) + count);
    return true;
}

/** Take so many off what markets are to buy, as they aren't for sale any more. */
function callOff(world: World, barn: AnimalBarn, count: number): void {
    let left = count;
    for (const market of markets(world)) {
        const { order } = market.trade[barn.animal];
        if (!order || !Number.isFinite(order.left) || left <= 0) continue;
        const off = Math.min(left, order.left);
        left -= off;
        setSellOrder(world, market, barn.animal, order.left - off);
    }
}

/** How many animals could go back from the pen among the others. */
export const keepable = (barn: AnimalBarn): number => Math.min(barn.penned, barn.places);

/** Put animals from the pen back among the others: they aren't sold, and grown pigs are kept to breed. */
export function keepBack(world: World, barn: AnimalBarn, count: number): boolean {
    if (count < 1 || count > keepable(barn)) return false;
    callOff(world, barn, count - Math.min(count, unsold(world, barn)));
    barn.herd += barn.takeOut(barn.animal, count);
    changed(world);
    return true;
}

/** Euros paid for animals that are sold on the spot. */
export const atOncePrice = (world: World, barn: AnimalBarn, count: number): number => Math.round(worthHere(world, barn.animal, count) * AT_ONCE);

/** Sell animals on the spot, for less than a market pays: first those in the pen, then ones that live here. */
export function sellAtOnce(world: World, barn: AnimalBarn, count: number): boolean {
    if (count < 1 || count > barn.penned + barn.herd) return false;
    const penned = Math.min(count, barn.penned);
    callOff(world, barn, penned - Math.min(penned, unsold(world, barn)));
    barn.takeOut(barn.animal, penned);
    barn.herd -= count - penned;
    if (!world.resource(Intake).sandbox) earn(world, atOncePrice(world, barn, count));
    changed(world);
    return true;
}

/** Fill a barn with animals, feed and straw, for the console. */
export function fillBarn(barn: AnimalBarn): void {
    barn.herd = barn.type.places;
    const [feed] = barn.type.feeds;
    barn.putIn(feed!, barn.spaceFor(feed!));
    barn.putIn("straw", barn.spaceFor("straw"));
}

export const AnimalsPlugin: Plugin = {
    name: "Animals",
    dependencies: [ClockPlugin, StructuresPlugin, MarketPlugin, GoodsHaulPlugin],
    initialize(world) {
        world.resource(GoodsRequests).push(animalRequests);
        world.resource(KeptGoods).push(keptForAnimals);
    },
    systems: [
        {
            name: "Animals/Live",
            update(world) {
                keepAnimals(world, gameDelta(world));
            },
        },
    ],
};
