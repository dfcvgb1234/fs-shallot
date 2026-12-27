import type { World } from "@dylanebert/shallot";
import { isBaleGood } from "./bales/stack";
import { formatMoney } from "./economy/money";
import { priceNow, priceTrend, setSellOrder } from "./economy/market";
import { isGrain } from "./fields/crop-types";
import { amountText, goodName, GOODS, lotOf, MARKET_GOODS, type MarketGood } from "./goods";
import { comingTo, sellProblem } from "./haul/goods";
import { type Market, storesWith } from "./structures";
import { element, row } from "./ui-fields";

const TRENDS = { rising: "▲", falling: "▼", steady: "–" };

/** The good each market's card has open. */
const opened = new WeakMap<Market, MarketGood>();

/** What is sold at a time, to begin with. */
const usual = (good: MarketGood) => (GOODS[good].unit === "head" ? 10 : isGrain(good) || isBaleGood(good) ? 20_000 : 1000);
const unitNames = { L: "Liters", kg: "Kilograms", head: "Animals" } as const;

/** How much of a good there is to be sold: not what a mill or the like keeps to work up. */
const inStore = (world: World, good: MarketGood): number => storesWith(world, good).reduce((sum, store) => sum + store.stockOf(good), 0);

/** Whether a market's card lists a good: every grain, straw and hay, and others once the player has some or has sold some here. */
export const listed = (world: World, market: Market, good: MarketGood): boolean =>
    isGrain(good) || isBaleGood(good) || market.trade[good].order !== null || market.trade[good].bought > 0 || inStore(world, good) > 0;

/** Rows of a market's card: what it pays for each good, and the sell order for one. `update` keeps the live figures current. */
export function marketRows(world: World, market: Market): { rows: HTMLElement[]; update(): void } {
    const stored = (good: MarketGood) => inStore(world, good);
    const tradeOf = (good: MarketGood) => market.trade[good];
    const setOrder = (amount: number) => setSellOrder(world, market, good, amount);
    const show = (g: MarketGood) => {
        // An amount that was typed stays for what is sold in the like.
        if (usual(g) !== usual(good)) amount.value = String(usual(g));
        opened.set(market, (good = g));
    };
    // To begin with, the one there is most of.
    let good = opened.get(market) ?? MARKET_GOODS.reduce((best, g) => (stored(g) / lotOf(g) > stored(best) / lotOf(best) ? g : best));

    const write = (node: HTMLElement, text: string) => {
        if (node.textContent !== text) node.textContent = text;
    };
    const goods = MARKET_GOODS.map((g) => {
        const price = element("span", { className: "grain-price", title: `For ${amountText(g, lotOf(g))}. It falls as you sell, and recovers over the months` });
        const trend = element("span", {});
        const store = element("span", { className: "grain-store", title: isGrain(g) ? "In your silos" : isBaleGood(g) ? "In your hay shelters" : "In your stores" });
        const button = element("button", { className: "grain-row", title: `Sell ${goodName(g)}` }, element("span", {}, GOODS[g].name), price, trend, store);
        button.dataset.crop = g;
        button.addEventListener("click", () => {
            show(g);
            update();
        });
        return { good: g, price, trend, store, button };
    });

    const title = element("div", { className: "card-section" });
    const sold = element("span", {});
    const status = element("div", { className: "field-hint market-status" });
    const amount = element("input", { className: "control-input market-amount", type: "number", min: "1", step: String(usual(good) / 20), value: String(usual(good)) });
    const unit = element("span", { className: "muted" });
    const sell = element("button", { className: "button primary market-sell" }, "Sell");
    const order = () => {
        const wanted = Math.round(Number(amount.value));
        if (wanted > 0 && Number.isFinite(wanted)) setOrder(wanted);
    };
    sell.addEventListener("click", order);
    amount.addEventListener("keydown", (event) => {
        if (event.key === "Enter") order();
    });
    const keep = element("button", { className: "button market-keep", title: "Haul this here whenever there is a load in store" }, "Keep selling");
    keep.addEventListener("click", () => setOrder(Infinity));
    const stop = element("button", { className: "button market-stop", title: "Send no more loads. Those on the road are still sold" }, "Stop");
    stop.addEventListener("click", () => setOrder(0));

    const list = element("div", {});
    const update = () => {
        const buttons = goods.filter((g) => listed(world, market, g.good)).map((g) => g.button);
        // Only when there are others, so that a click isn't lost.
        if (buttons.length !== list.children.length || buttons.some((button, i) => list.children[i] !== button)) list.replaceChildren(...buttons);
        for (const g of goods) {
            const trade = tradeOf(g.good);
            write(g.price, formatMoney(priceNow(world, trade)));
            const trend = priceTrend(trade);
            write(g.trend, TRENDS[trend]);
            g.trend.className = trend;
            g.trend.title = `The price is ${trend}`;
            write(g.store, `${trade.order ? "selling · " : ""}${amountText(g.good, stored(g.good))}`);
            g.button.classList.toggle("active", g.good === good);
        }
        const trade = tradeOf(good);
        keep.classList.toggle("active", trade.order?.left === Infinity);
        stop.disabled = !trade.order;
        write(title, `Sell ${goodName(good)}`);
        write(unit, GOODS[good].unit);
        amount.title = `${unitNames[GOODS[good].unit]} to sell${GOODS[good].carried === "bale" ? ", in whole bales" : ""}`;
        write(sold, trade.bought > 0 ? `${amountText(good, trade.bought)} for ${formatMoney(trade.paid)}` : "Nothing yet");
        const coming = comingTo(world, market, good);
        const wanted = trade.order ? (trade.order.left === Infinity ? "Selling all there is" : `${amountText(good, trade.order.left)} still to sell`) : coming > 0 ? "Last load" : "";
        const problem = sellProblem(world, market, good);
        write(status, [wanted, coming > 0 ? `${amountText(good, coming)} on the way` : "", problem ?? ""].filter(Boolean).join(" · "));
        status.hidden = !status.textContent;
    };
    update();
    return {
        rows: [
            element("div", { className: "card-section" }, "Prices for 1,000 L or kg, and your stock"),
            list,
            title,
            row("Sold here", sold),
            element("div", { className: "market-order" }, amount, unit, sell, keep, stop),
            status,
        ],
        update,
    };
}
