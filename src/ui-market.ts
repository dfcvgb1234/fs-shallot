import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { priceNow, priceTrend, setSellOrder } from "./economy/market";
import { onTheWay, saleProblem } from "./haul";
import { type Market, Silo, Structures } from "./structures";
import { element, row } from "./ui-fields";

const liters = (v: number) => `${Math.round(v).toLocaleString("en")} L`;
const TRENDS = { rising: "▲ rising", falling: "▼ falling", steady: "steady" };

/** Rows of a market's card: its price, and the sell order. `update` keeps the live figures current. */
export function marketRows(world: World, market: Market): { rows: HTMLElement[]; update(): void } {
    const price = element("span", { className: "market-price" });
    const trend = element("span", {});
    const store = element("span", {});
    const sold = element("span", {});
    const status = element("div", { className: "field-hint market-status" });
    const amount = element("input", { className: "control-input market-amount", type: "number", min: "1000", step: "1000", value: "20000", title: "Liters to sell" });
    const sell = element("button", { className: "button primary market-sell" }, "Sell");
    const order = () => {
        const wanted = Math.round(Number(amount.value));
        if (wanted > 0 && Number.isFinite(wanted)) setSellOrder(world, market, wanted);
    };
    sell.addEventListener("click", order);
    amount.addEventListener("keydown", (event) => {
        if (event.key === "Enter") order();
    });
    const keep = element("button", { className: "button market-keep", title: "Haul grain here whenever there is a load in the silos" }, "Keep selling");
    keep.addEventListener("click", () => setSellOrder(world, market, Infinity));
    const stop = element("button", { className: "button market-stop", title: "Send no more loads. Those on the road are still sold" }, "Stop");
    stop.addEventListener("click", () => setSellOrder(world, market, 0));
    keep.classList.toggle("active", market.order?.left === Infinity);
    stop.disabled = !market.order;

    const write = (node: HTMLElement, text: string) => {
        if (node.textContent !== text) node.textContent = text;
    };
    const update = () => {
        write(price, `${formatMoney(priceNow(world, market))} per 1,000 L`);
        write(trend, TRENDS[priceTrend(market)]);
        const grain = world.resource(Structures).list.reduce((sum, s) => sum + (s instanceof Silo ? s.grain : 0), 0);
        write(store, liters(grain));
        write(sold, market.bought > 0 ? `${liters(market.bought)} for ${formatMoney(market.paid)}` : "Nothing yet");
        const coming = onTheWay(world, market);
        const wanted = market.order ? (market.order.left === Infinity ? "Selling all there is" : `${liters(market.order.left)} still to sell`) : coming > 0 ? "Last load" : "";
        const problem = saleProblem(world, market);
        write(status, [wanted, coming > 0 ? `${liters(coming)} on the way` : "", problem ?? ""].filter(Boolean).join(" · "));
        status.hidden = !status.textContent;
    };
    update();
    return {
        rows: [
            element("div", { className: "card-section" }, "Wheat"),
            row("Price", price, "It falls as you sell, and recovers over the months"),
            row("Trend", trend),
            row("In your silos", store),
            row("Sold here", sold),
            element("div", { className: "card-section" }, "Sell"),
            element("div", { className: "market-order" }, amount, element("span", { className: "muted" }, "L"), sell, keep, stop),
            status,
        ],
        update,
    };
}
