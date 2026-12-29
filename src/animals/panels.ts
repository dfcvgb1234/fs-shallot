import type { World } from "@dylanebert/shallot";
import { comingTo } from "../haul/goods";
import { distance } from "../hitching";
import { Intake } from "../planning/intake";
import { buildingOf } from "../sim/building";
import { Structures } from "../structures";
import { AnimalBarn, atOncePrice, barnStatus, breedingProblem, buyCost, buyProblem, keepable, MANURE_REACH, ManureStore, manureStoresNear, monthlyWorth, needs, sendable, sendProblem } from ".";

/** What the cards of barns with animals and of manure stores show, as plain data (see ../sim/panels). */

const FEW = "There aren't that many";

/** A barn with animals, and what comes of buying or selling a `count` of them: Infinity for as many as can be. */
export function barn(world: World, { id, count }: { id: number; count: number }) {
    const barn = buildingOf(world, id, AnimalBarn);
    if (!barn) return null;
    const { type, animal } = barn;
    const { sandbox } = world.resource(Intake);
    const wants = needs(world, barn);
    const some = (most: number) => (Number.isFinite(count) ? count : Math.max(1, most));
    const buy = some(barn.places);
    const send = some(sendable(world, barn));
    const all = barn.penned + barn.herd;
    const sell = some(all);
    const keep = some(keepable(barn));
    const [store] = manureStoresNear(world, barn);
    return {
        sandbox,
        animal,
        status: barnStatus(world, barn),
        /** whether they go short of something, or it is full */
        stuck: barn.herd > 0 && (barn.full || barn.care <= 0.5),
        problems: barn.herd ? wants.flatMap(({ problem }) => problem ?? []) : [],
        herd: barn.herd,
        places: type.places,
        penned: barn.penned,
        pen: type.pen,
        care: barn.care,
        needs: wants.map(({ label, share, met }) => ({ label, share, met })),
        /** why there are no young, or null; and days from one to the next */
        barren: breedingProblem(barn),
        breeds: Math.max(1, Math.round(30 / (barn.herd * type.breeds))),
        /** of each, how many that would be, what they cost or bring in, and why it can't be, or null */
        buy: { count: buy, price: buyCost(world, barn, buy), problem: buyProblem(world, barn, buy) },
        send: { count: send, problem: sendProblem(world, barn, send) },
        sell: { count: sell, price: atOncePrice(world, barn, sell), problem: sell <= all ? null : FEW },
        keep: { count: keep, problem: keep <= keepable(barn) ? null : FEW },
        feeds: type.feeds.map((good) => ({ good, there: barn.stockOf(good) })),
        feedRoom: type.feedRoom,
        straw: { there: barn.stockOf("straw"), room: type.strawRoom },
        /** what they give, and how much of it is here: the animals themselves where they are what is sold */
        product: { good: type.product, there: barn.stockOf(type.product), room: type.room },
        manure: { there: barn.manure, room: type.manureRoom, goesTo: store ? store.name || store.label : null },
        /** each animal, a month */
        each: { gives: type.gives, eats: type.eats, straw: type.straw },
        worth: monthlyWorth(world, barn),
        supply: [...type.feeds, "straw" as const].map((good) => ({ good, kept: !barn.unsupplied.has(good), coming: comingTo(world, barn, good) })),
    };
}

export function manure(world: World, { id }: { id: number }) {
    const store = buildingOf(world, id, ManureStore);
    if (!store) return null;
    const near = world.resource(Structures).list.filter((s) => s instanceof AnimalBarn && s.construction === null && distance(s.position, store.position) <= MANURE_REACH);
    return { there: store.stockOf("manure"), room: store.capacityOf("manure"), from: near.map((s) => s.name || s.label) };
}
