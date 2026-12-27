import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { priceNow, priceTrend, setSellOrder, setStrawOrder } from "./economy/market";
import { type Crop, CROPS, grainName } from "./fields";
import { onTheWay, saleProblem } from "./haul";
import { strawOnTheWay, strawProblem } from "./haul/bales";
import { HayShelter, type Market, Silo, Structures } from "./structures";
import { element, row } from "./ui-fields";

/** What a market buys. */
type Good = Crop | "straw";
const GOODS: readonly Good[] = [...CROPS, "straw"];

const goodName = (good: Good) => (good === "straw" ? "Straw" : grainName(good));
/** An amount of a good: straw is weighed, in kg. */
const amountText = (good: Good, v: number) => `${Math.round(v).toLocaleString("en")} ${good === "straw" ? "kg" : "L"}`;
const TRENDS = { rising: "▲", falling: "▼", steady: "–" };

/** The good each market's card has open. */
const opened = new WeakMap<Market, Good>();

/** Rows of a market's card: what it pays for every grain and for straw, and the sell order for one. `update` keeps the live figures current. */
export function marketRows(world: World, market: Market): { rows: HTMLElement[]; update(): void } {
    const stored = (good: Good) =>
        world.resource(Structures).list.reduce((sum, s) => sum + (good === "straw" ? (s instanceof HayShelter ? s.straw : 0) : s instanceof Silo && s.holds === good ? s.grain : 0), 0);
    const tradeOf = (good: Good) => (good === "straw" ? market.straw : market.trade[good]);
    const setOrder = (amount: number) => (good === "straw" ? setStrawOrder(world, market, amount) : setSellOrder(world, market, good, amount));
    // To begin with, the one there is most of.
    let good = opened.get(market) ?? GOODS.reduce((best, g) => (stored(g) > stored(best) ? g : best));

    const write = (node: HTMLElement, text: string) => {
        if (node.textContent !== text) node.textContent = text;
    };
    const goods = GOODS.map((g) => {
        const price = element("span", { className: "grain-price", title: `For ${amountText(g, 1000)}. It falls as you sell, and recovers over the months` });
        const trend = element("span", {});
        const store = element("span", { className: "grain-store", title: g === "straw" ? "In your hay shelters" : "In your silos" });
        const button = element("button", { className: "grain-row", title: `Sell ${goodName(g).toLowerCase()}` }, element("span", {}, goodName(g)), price, trend, store);
        button.dataset.crop = g;
        button.addEventListener("click", () => {
            opened.set(market, (good = g));
            update();
        });
        return { good: g, price, trend, store, button };
    });

    const title = element("div", { className: "card-section" });
    const sold = element("span", {});
    const status = element("div", { className: "field-hint market-status" });
    const amount = element("input", { className: "control-input market-amount", type: "number", min: "1000", step: "1000", value: "20000" });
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

    const update = () => {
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
        write(title, `Sell ${goodName(good).toLowerCase()}`);
        write(unit, good === "straw" ? "kg" : "L");
        amount.title = good === "straw" ? "Kilograms to sell, in whole bales" : "Liters to sell";
        write(sold, trade.bought > 0 ? `${amountText(good, trade.bought)} for ${formatMoney(trade.paid)}` : "Nothing yet");
        const coming = good === "straw" ? strawOnTheWay(world, market) : onTheWay(world, market, good);
        const wanted = trade.order ? (trade.order.left === Infinity ? "Selling all there is" : `${amountText(good, trade.order.left)} still to sell`) : coming > 0 ? "Last load" : "";
        const problem = good === "straw" ? strawProblem(world, market) : saleProblem(world, market, good);
        write(status, [wanted, coming > 0 ? `${amountText(good, coming)} on the way` : "", problem ?? ""].filter(Boolean).join(" · "));
        status.hidden = !status.textContent;
    };
    update();
    return {
        rows: [
            element("div", { className: "card-section" }, "Prices for 1,000 L or kg, and your stock"),
            ...goods.map((g) => g.button),
            title,
            row("Sold here", sold),
            element("div", { className: "market-order" }, amount, unit, sell, keep, stop),
            status,
        ],
        update,
    };
}
