import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { priceNow, priceTrend, setSellOrder } from "./economy/market";
import { type Crop, CROPS, grainName } from "./fields";
import { onTheWay, saleProblem } from "./haul";
import { type Market, Silo, Structures } from "./structures";
import { element, row } from "./ui-fields";

const liters = (v: number) => `${Math.round(v).toLocaleString("en")} L`;
const TRENDS = { rising: "▲", falling: "▼", steady: "–" };

/** The grain each market's card has open. */
const opened = new WeakMap<Market, Crop>();

/** Rows of a market's card: what it pays for every grain, and the sell order for one. `update` keeps the live figures current. */
export function marketRows(world: World, market: Market): { rows: HTMLElement[]; update(): void } {
    const stored = (crop: Crop) =>
        world.resource(Structures).list.reduce((sum, s) => sum + (s instanceof Silo && s.holds === crop ? s.grain : 0), 0);
    // To begin with, the grain there is most of.
    let crop = opened.get(market) ?? CROPS.reduce((best, c) => (stored(c) > stored(best) ? c : best));

    const write = (node: HTMLElement, text: string) => {
        if (node.textContent !== text) node.textContent = text;
    };
    const grains = CROPS.map((c) => {
        const price = element("span", { className: "grain-price", title: "For 1,000 L. It falls as you sell, and recovers over the months" });
        const trend = element("span", {});
        const store = element("span", { className: "grain-store", title: "In your silos" });
        const button = element("button", { className: "grain-row", title: `Sell ${grainName(c).toLowerCase()}` }, element("span", {}, grainName(c)), price, trend, store);
        button.dataset.crop = c;
        button.addEventListener("click", () => {
            opened.set(market, (crop = c));
            update();
        });
        return { crop: c, price, trend, store, button };
    });

    const title = element("div", { className: "card-section" });
    const sold = element("span", {});
    const status = element("div", { className: "field-hint market-status" });
    const amount = element("input", { className: "control-input market-amount", type: "number", min: "1000", step: "1000", value: "20000", title: "Liters to sell" });
    const sell = element("button", { className: "button primary market-sell" }, "Sell");
    const order = () => {
        const wanted = Math.round(Number(amount.value));
        if (wanted > 0 && Number.isFinite(wanted)) setSellOrder(world, market, crop, wanted);
    };
    sell.addEventListener("click", order);
    amount.addEventListener("keydown", (event) => {
        if (event.key === "Enter") order();
    });
    const keep = element("button", { className: "button market-keep", title: "Haul this grain here whenever there is a load in the silos" }, "Keep selling");
    keep.addEventListener("click", () => setSellOrder(world, market, crop, Infinity));
    const stop = element("button", { className: "button market-stop", title: "Send no more loads. Those on the road are still sold" }, "Stop");
    stop.addEventListener("click", () => setSellOrder(world, market, crop, 0));

    const update = () => {
        for (const g of grains) {
            const trade = market.trade[g.crop];
            write(g.price, formatMoney(priceNow(world, trade)));
            const trend = priceTrend(trade);
            write(g.trend, TRENDS[trend]);
            g.trend.className = trend;
            g.trend.title = `The price is ${trend}`;
            write(g.store, trade.order ? `selling · ${liters(stored(g.crop))}` : liters(stored(g.crop)));
            g.button.classList.toggle("active", g.crop === crop);
        }
        const trade = market.trade[crop];
        keep.classList.toggle("active", trade.order?.left === Infinity);
        stop.disabled = !trade.order;
        write(title, `Sell ${grainName(crop).toLowerCase()}`);
        write(sold, trade.bought > 0 ? `${liters(trade.bought)} for ${formatMoney(trade.paid)}` : "Nothing yet");
        const coming = onTheWay(world, market, crop);
        const wanted = trade.order ? (trade.order.left === Infinity ? "Selling all there is" : `${liters(trade.order.left)} still to sell`) : coming > 0 ? "Last load" : "";
        const problem = saleProblem(world, market, crop);
        write(status, [wanted, coming > 0 ? `${liters(coming)} on the way` : "", problem ?? ""].filter(Boolean).join(" · "));
        status.hidden = !status.textContent;
    };
    update();
    return {
        rows: [
            element("div", { className: "card-section" }, "Prices for 1,000 L, and your stock"),
            ...grains.map((g) => g.button),
            title,
            row("Sold here", sold),
            element("div", { className: "market-order" }, amount, element("span", { className: "muted" }, "L"), sell, keep, stop),
            status,
        ],
        update,
    };
}
