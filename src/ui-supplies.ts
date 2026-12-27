import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { AUTO_AMOUNT, AUTO_LOW, buyProblem, buySupply, liquidProblem, setAutoBuy, setLiquid, supplyCost } from "./economy/supplies";
import { SPREAD_RATE, type Good, goodName, GOODS, amountText, lotOf, SEED_RATE } from "./goods";
import { LIQUIDS, LiquidTank, SEED_ROOM, SeedSilo, type SupplyStore } from "./structures";
import { element, row } from "./ui-fields";

/** The good each store's card has open, and how much of it is to be bought. */
const opened = new WeakMap<SupplyStore, { good: Good; amount: number }>();

/** What is bought at a time, to begin with, in L. */
const USUAL = 1000;

/** L of a supply that go on a hectare. */
const perHectare = (good: Good): number => 10_000 * (good === "solid-fertilizer" ? SPREAD_RATE.solid : good === "liquid-fertilizer" ? SPREAD_RATE.liquid : good === "herbicide" ? SPREAD_RATE.herbicide : SEED_RATE);

/** Rows of a supply store's card: what is in it, buying more, and whether that is done by itself. `update` keeps the live figures current. */
export function supplyRows(world: World, store: SupplyStore): { rows: HTMLElement[]; update(): void } {
    const [first] = store.goods;
    const order = opened.get(store) ?? { good: first!, amount: USUAL };
    // A tank may have been set to something else.
    if (!store.goods.includes(order.good)) order.good = first!;
    opened.set(store, order);

    const write = (node: HTMLElement, text: string) => {
        if (node.textContent !== text) node.textContent = text;
    };
    const goods = store.goods.map((good) => {
        const price = element("span", { className: "grain-price", title: `For ${amountText(good, lotOf(good))}` }, formatMoney(supplyCost(world, good, lotOf(good))));
        const auto = element("span", { className: "muted" });
        const stock = element("span", { className: "grain-store supply-stock", title: "In this store" });
        const button = element("button", { className: "grain-row supply-row", title: `Buy ${goodName(good)}` }, element("span", {}, GOODS[good].name), price, auto, stock);
        button.dataset.good = good;
        button.addEventListener("click", () => {
            order.good = good;
            update();
        });
        return { good, auto, stock, button };
    });
    const level = element("span", { className: "silo-level" });
    const title = element("div", { className: "card-section" });
    const lasts = element("span", {});
    const amount = element("input", { className: "control-input market-amount supply-amount", type: "number", min: "1", step: "100", value: String(order.amount), title: "Liters to buy" });
    const buy = element("button", { className: "button primary supply-buy" });
    const most = element("button", { className: "button supply-most", title: "As much as fits" }, "Fill up");
    const status = element("div", { className: "field-hint market-status supply-status" });
    const box = element("input", { type: "checkbox", className: "tick supply-auto" });
    amount.addEventListener("input", () => {
        order.amount = Math.round(Number(amount.value));
        update();
    });
    const press = () => {
        if (buySupply(world, store, order.good, order.amount)) update();
    };
    buy.addEventListener("click", press);
    amount.addEventListener("keydown", (event) => {
        if (event.key === "Enter") press();
    });
    most.addEventListener("click", () => {
        order.amount = Math.floor(store.spaceFor(order.good));
        amount.value = String(order.amount);
        update();
    });
    box.addEventListener("change", () => {
        box.blur();
        setAutoBuy(world, store, order.good, box.checked);
    });
    const kinds =
        store instanceof LiquidTank
            ? LIQUIDS.map((liquid) => {
                  const button = element("button", { className: `button tank-liquid${liquid === store.liquid ? " active" : ""}` }, GOODS[liquid].name);
                  button.addEventListener("click", () => setLiquid(world, store, liquid));
                  return { liquid, button };
              })
            : [];

    function update(): void {
        const { good } = order;
        for (const g of goods) {
            write(g.stock, amountText(g.good, store.stockOf(g.good)));
            write(g.auto, store.auto.has(g.good) ? "auto" : "");
            g.button.classList.toggle("active", g.good === good);
        }
        const inside = store instanceof SeedSilo ? store.total : store.stockOf(good);
        const room = store instanceof SeedSilo ? SEED_ROOM : store.capacityOf(good);
        write(level, `${Math.round(inside).toLocaleString("en")} of ${room.toLocaleString("en")} L`);
        write(title, `Buy ${goodName(good)}`);
        write(lasts, `${(store.stockOf(good) / perHectare(good)).toFixed(1)} ha, at ${perHectare(good)} L/ha`);
        const problem = buyProblem(world, store, good, order.amount);
        write(buy, order.amount > 0 ? `Buy · ${formatMoney(supplyCost(world, good, order.amount))}` : "Buy");
        buy.disabled = problem !== null;
        most.disabled = store.spaceFor(good) < 1;
        write(status, problem ? `${problem}.` : "");
        status.hidden = !problem;
        box.checked = store.auto.has(good);
        for (const { liquid, button } of kinds) {
            const full = store instanceof LiquidTank && liquid !== store.liquid ? liquidProblem(store) : null;
            button.disabled = full !== null;
            button.title = full ?? `Keep ${goodName(liquid)} in it`;
        }
    }
    update();
    const share = (part: number) => `${Math.round(part * 100)}%`;
    return {
        rows: [
            ...(kinds.length ? [element("div", { className: "surface-row" }, ...kinds.map((k) => k.button))] : []),
            row("In store", level, store instanceof SeedSilo ? "The seed of every crop is kept apart, and shares this room" : ""),
            element("div", { className: "card-section" }, "Price of 1,000 L, and what is here"),
            element("div", {}, ...goods.map((g) => g.button)),
            title,
            row("Enough for", lasts),
            element("div", { className: "market-order" }, amount, element("span", { className: "muted" }, "L"), buy, most),
            status,
            element("label", { className: "tick-label", title: `Below ${share(AUTO_LOW)} of the room there is, another ${share(AUTO_AMOUNT)} is bought, if there is money for it` }, box, "Buy automatically when low"),
        ],
        update,
    };
}
