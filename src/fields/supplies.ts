import type { World } from "@dylanebert/shallot";
import { worthHere } from "../economy/difficulty";
import { earn } from "../economy/money";
import { amountText, type Good, goodName } from "../goods";
import { nearest } from "../hitching";
import { Intake } from "../planning/intake";
import { DREGS, isStore, stockOf, storesFor, storesWith, stores, Structures, SupplyStore } from "../structures";
import type { Hold } from "../vehicles";
import { type Field, Fields } from ".";
import { polygonArea } from "./geometry";
import type { Supply, Tank } from "./refill";
import type { TractorJob, WorkTool } from "./tractor-work";

/** What goes on the fields out of the farm's stores: who pays for it, whether there is any, and the tools that fill up with it. */

/** More seed and so on is asked for than a field takes to the liter: the last lane goes over some of the one before it. */
const OVER = 1.05;

/** L of something else left in a tool that is worth a trip to put it back; less is paid back when the tool is filled. */
const REST = 20;

/** Whether work on a field takes its seed and so on from the farm's own stores. The sandbox needs none, and for work on a neighbour's field they supply it. */
export const suppliedByFarm = (world: World, field: Field): boolean => !field.owner && !world.resource(Intake).sandbox;

/** Liters of a supply the farm's stores need for a field, at so many on a m²: none where they aren't used. */
export const supplyNeed = (world: World, field: Field, rate: number): number => (suppliedByFarm(world, field) ? polygonArea(field.points) * rate * OVER : 0);

/** What keeps each supply, as the player knows it. */
const keeperOf = (good: Good): string => (good.endsWith("-seed") ? "seed silo" : good === "solid-fertilizer" ? "fertilizer silo" : good === "manure" ? "manure store" : "liquid tank");

/** Something that keeps a field from being worked: in two or three words, and in full. */
export interface Lack {
    short: string;
    full: string;
}

/** What is missing for a field to be given a good, or null when the farm has some or the field needs none. */
export function supplyProblem(world: World, field: Field, good: Good): Lack | null {
    if (!suppliedByFarm(world, field) || storesWith(world, good, DREGS).length) return null;
    const [name, keeper] = [goodName(good), keeperOf(good)];
    if (good === "manure") return stores(world).some((store) => store.goods.includes(good)) ? { short: "No manure", full: "There is no manure in store: it comes from barns with animals near a manure store" } : { short: "No manure", full: "Build a manure store near a barn with animals first" };
    if (stores(world).some((store) => store.goods.includes(good))) return { short: `No ${name}`, full: `There is no ${name} on the farm: buy some at a ${keeper}` };
    const built = world.resource(Structures).list.filter((s) => s.label.toLowerCase() === keeper);
    if (built.some((s) => s.construction !== null && isStore(s) && s.goods.includes(good))) return { short: `No ${name}`, full: `The ${keeper} isn't finished yet` };
    if (built.length) return { short: `No ${name}`, full: `No ${keeper} is set to ${name}: change an empty one, or build another` };
    return { short: `No ${keeper}`, full: `Build a ${keeper} first, to keep ${name} in` };
}

/** Says so when what is in store is not enough for all of a field that needs so much of it, or null. */
export function partProblem(world: World, field: Field, good: Good, need: number): string | null {
    if (need <= 0 || supplyProblem(world, field, good)) return null;
    const there = stockOf(world, good);
    const more = stores(world).some((store) => store instanceof SupplyStore && store.auto.has(good));
    if (there >= need || more) return null;
    return `There is only ${amountText(good, there)} of ${goodName(good)}, enough for ${Math.floor((there / need) * 100)}% of the field: the machine waits when it runs out`;
}

/** A tool's hold as a job that puts out one good sees it: what is in it of another counts for nothing. */
const tankFor = (hold: Hold, good: Good): Tank => ({
    get level() {
        return hold.good === good ? hold.amount : 0;
    },
    set level(level) {
        if (hold.good === good) hold.amount = level;
    },
    capacity: hold.capacityOf(good),
});

/** What a kind of field work puts out of the farm's stores. */
export interface FromStores<T extends WorkTool> {
    /** what the tool carries it in */
    hold(tool: T): Hold;
    /** what a job puts out */
    good(world: World, job: TractorJob<T>): Good;
    /** L of it that go on a m² */
    rate(good: Good): number;
}

/**
 * The supply of field work that fills up at the farm's stores, taking along what the field needs. A tool with
 * something else left in it puts that back first: at the store it fills up at if that has room, else at another
 * one. Where there is no room at all, or it is only a little, it is paid back.
 */
export function storeSupply<T extends WorkTool>({ hold: holdOf, good: goodOf, rate }: FromStores<T>): Supply<T> {
    /** what the tool has in it that the job can't use */
    const restIn = (hold: Hold, good: Good) => (hold.good === good ? 0 : hold.amount);
    return {
        onlyNeeded: true,
        tank: (tool, job, world) => tankFor(holdOf(tool), goodOf(world, job)),
        used: (world, job, field) => (suppliedByFarm(world, field) ? rate(goodOf(world, job)) : 0),
        find(world, job) {
            const [hold, good, at] = [holdOf(job.tool), goodOf(world, job), job.vehicle.position];
            const filled = storesWith(world, good, DREGS);
            if (!filled.length) return null;
            const rest = restIn(hold, good);
            const open = rest > 0 ? storesFor(world, hold.good, rest) : [];
            return nearest(filled.filter((store) => open.includes(store)), at) ?? (rest > REST ? nearest(open, at) : null) ?? nearest(filled, at);
        },
        take(world, dock, job, amount) {
            if (!isStore(dock)) return 0;
            const [hold, good] = [holdOf(job.tool), goodOf(world, job)];
            if (restIn(hold, good) > 0) {
                hold.take(dock.putIn(hold.good, hold.amount));
                if (hold.amount > 0 && dock.stockOf(good) > 0) earn(world, worthHere(world, hold.good, hold.take(hold.amount)));
                if (hold.amount > 0) return 0;
            }
            const got = dock.takeOut(good, amount);
            if (got > 0) hold.good = good;
            return got;
        },
        none: (world, job) => {
            const good = goodOf(world, job);
            const field = world.resource(Fields).list.find((f) => f.id === job.field);
            return (field && supplyProblem(world, field, good)?.full) ?? `There is no ${goodName(good)} on the farm`;
        },
    };
}
