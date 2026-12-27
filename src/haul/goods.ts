import type { World } from "@dylanebert/shallot";
import { isGrain } from "../fields/crop-types";
import type { MarketGood } from "../goods";
import type { Market } from "../structures";
import { onTheWay, saleProblem } from ".";
import { strawOnTheWay, strawProblem } from "./bales";

/** How much of a market's order for a good is on its way to it. */
export function comingTo(world: World, market: Market, good: MarketGood): number {
    if (isGrain(good)) return onTheWay(world, market, good);
    return good === "straw" ? strawOnTheWay(world, market) : 0;
}

/** What keeps a market's order for a good from being filled, for the player, or null. */
export function sellProblem(world: World, market: Market, good: MarketGood): string | null {
    if (isGrain(good)) return saleProblem(world, market, good);
    return good === "straw" ? strawProblem(world, market) : null;
}
