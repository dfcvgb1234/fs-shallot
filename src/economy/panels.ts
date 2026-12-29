import type { World } from "@dylanebert/shallot";
import { isBaleGood } from "../bales/stack";
import { Contracts, hasContracts } from "../contracts";
import { isGrain } from "../fields/crop-types";
import { sprinklerBill } from "../fields/sprinkling";
import { type Good, lotOf, MARKET_GOODS, type MarketGood } from "../goods";
import { comingTo, sellProblem } from "../haul/goods";
import { Intake } from "../planning/intake";
import { productionBill } from "../production";
import { buildingOf } from "../sim/building";
import { LiquidTank, Market, SEED_ROOM, SeedSilo, storesWith, SupplyStore } from "../structures";
import { wageBill } from "../workers";
import { Clock, DAYS_PER_MONTH, MONTH, realSpeed, today } from "./clock";
import { Difficulty } from "./difficulty";
import { nextInstallment, overdraftRate } from "./credit";
import { borrowable, creditLimit, loanDebt, Loans, MOST_MISSES, payOffProblem } from "./loans";
import { priceNow, priceTrend } from "./market";
import { Money } from "./money";
import { assets, netWorth } from "./net-worth";
import { buyProblem, liquidProblem, supplyCost } from "./supplies";

/** What the panels about money show, as plain data (see ../sim/panels). */

/** The bar along the top. */
export function topBar(world: World) {
    const { elapsed, paused, speed } = world.resource(Clock);
    return { elapsed, paused, speed, pace: realSpeed(world), balance: world.resource(Money).balance, sandbox: world.resource(Intake).sandbox };
}

/** What the farm is worth, what the bank makes of it, and the loans. */
export function bank(world: World) {
    const { score, list } = world.resource(Loans);
    const { year, amount } = world.resource(Contracts).earned;
    const debt = loanDebt(world);
    return {
        day: Math.floor((world.resource(Clock).elapsed / MONTH) * DAYS_PER_MONTH),
        balance: world.resource(Money).balance,
        own: assets(world),
        debt,
        worth: netWorth(world, debt),
        /** euros of contracts this year, or null for who has none */
        contracts: hasContracts(world) ? (year === Math.floor(today(world) / 12) ? amount : 0) : null,
        /** euros a month */
        running: { wages: wageBill(world), productions: productionBill(world), watering: sprinklerBill(world) },
        score,
        borrowable: borrowable(world),
        creditLine: creditLimit(world),
        overdraftRate: overdraftRate(score, world.resource(Difficulty).interest),
        /** whether it lends no more until something is paid */
        blocked: list.some((l) => l.misses >= MOST_MISSES),
        loans: list.map(({ id, label, every, rate, payment, owed, overdue, misses, takesAt, due, left }, i) => ({
            id, label, every, rate, payment, owed, overdue, misses, takesAt, due, left,
            next: nextInstallment(list[i]!).amount,
            /** why it can't be paid off, or null */
            problem: payOffProblem(world, id),
        })),
    };
}

/** How hard the game is. */
export const difficulty = (world: World) => ({ ...world.resource(Difficulty) });

/** What the bank has to say, or "". */
export const bankNews = (world: World): string => world.resource(Loans).news;

/** What a market pays for each good, and more about the `good` that is looked at: without one, that of which there is most. */
export function market(world: World, { id, good }: { id: number; good: MarketGood | null }) {
    const market = buildingOf(world, id, Market);
    if (!market) return null;
    const goods = MARKET_GOODS.map((good) => {
        const trade = market.trade[good];
        // Not what a mill or the like keeps to work up.
        const stored = storesWith(world, good).reduce((sum, store) => sum + store.stockOf(good), 0);
        return {
            good,
            stored,
            price: priceNow(world, trade),
            trend: priceTrend(trade),
            /** how much of an order is left, Infinity for all there is, or null */
            order: trade.order?.left ?? null,
            bought: trade.bought,
            paid: trade.paid,
            // Every grain, straw and hay, and others once the player has some or has sold some here.
            listed: isGrain(good) || isBaleGood(good) || trade.order !== null || trade.bought > 0 || stored > 0,
        };
    });
    const looked = good ?? goods.reduce((best, g) => (g.stored / lotOf(g.good) > best.stored / lotOf(best.good) ? g : best)).good;
    return { goods, good: looked, coming: comingTo(world, market, looked), problem: sellProblem(world, market, looked) };
}

/** What is in a store of supplies, and what an `amount` more of a `good` costs: of its first one if it doesn't keep that. */
export function supplies(world: World, { id, good, amount }: { id: number; good: Good | null; amount: number }) {
    const store = buildingOf(world, id, SupplyStore);
    if (!store) return null;
    const looked = good && store.goods.includes(good) ? good : store.goods[0]!;
    return {
        goods: store.goods.map((good) => ({ good, price: supplyCost(world, good, lotOf(good)), stock: store.stockOf(good), auto: store.auto.has(good) })),
        /** what a tank is for, and why that can't be changed, or null; null for what isn't one */
        tank: store instanceof LiquidTank ? { liquid: store.liquid, problem: liquidProblem(store) } : null,
        /** whether all goods share the room */
        shared: store instanceof SeedSilo,
        good: looked,
        inside: store instanceof SeedSilo ? store.total : store.stockOf(looked),
        room: store instanceof SeedSilo ? SEED_ROOM : store.capacityOf(looked),
        space: store.spaceFor(looked),
        cost: supplyCost(world, looked, amount),
        problem: buyProblem(world, store, looked, amount),
    };
}
