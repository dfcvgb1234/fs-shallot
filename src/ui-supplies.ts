import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { AUTO_AMOUNT, AUTO_LOW } from "./economy/supplies";
import { SPREAD_RATE, type Good, goodName, GOODS, amountText, lotOf, SEED_RATE } from "./goods";
import { look, send } from "./protocol";
import { LIQUIDS } from "./structures";
import { element, row } from "./ui-fields";
import { landSize, landUnit, perLand } from "./units";

/** The good each store's card has open, and how much of it is to be bought, by the store's id, in each world. */
const Opened = { create: () => new Map<number, { good: Good; amount: number }>() };

/** What is bought at a time, to begin with, in L. */
const USUAL = 1000;

/** L of a supply that go on a square meter. */
const perMeter = (good: Good): number => (good === "solid-fertilizer" ? SPREAD_RATE.solid : good === "liquid-fertilizer" ? SPREAD_RATE.liquid : good === "herbicide" ? SPREAD_RATE.herbicide : SEED_RATE);

/** Rows of a supply store's card: what is in it, buying more, and whether that is done by itself. `update` keeps the live figures current. Null while nothing is known of it. */
export function supplyRows(world: World, id: number): { rows: HTMLElement[]; update(): void } | null {
    const opened = world.resource(Opened);
    const before = opened.get(id);
    const first = look(world, "supplies", { id, good: before?.good ?? null, amount: before?.amount ?? USUAL });
    if (!first) return null;
    // A tank may have been set to something else.
    const order = { good: first.good, amount: before?.amount ?? USUAL };
    opened.set(id, order);
    let { space } = first;

    const write = (node: HTMLElement, text: string) => {
        if (node.textContent !== text) node.textContent = text;
    };
    const goods = first.goods.map(({ good, price: cost }) => {
        const price = element("span", { className: "grain-price", title: `For ${amountText(good, lotOf(good))}` }, formatMoney(cost));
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
    const press = () => send(world, { type: "buySupply", store: id, good: order.good, amount: order.amount }).then(update);
    buy.addEventListener("click", press);
    amount.addEventListener("keydown", (event) => {
        if (event.key === "Enter") press();
    });
    most.addEventListener("click", () => {
        order.amount = Math.floor(space);
        amount.value = String(order.amount);
        update();
    });
    box.addEventListener("change", () => {
        box.blur();
        send(world, { type: "autoBuy", store: id, good: order.good, on: box.checked });
    });
    const kinds =
        first.tank
            ? LIQUIDS.map((liquid) => {
                  const button = element("button", { className: `button tank-liquid${liquid === first.tank!.liquid ? " active" : ""}` }, GOODS[liquid].name);
                  button.addEventListener("click", () => send(world, { type: "setLiquid", store: id, liquid }));
                  return { liquid, button };
              })
            : [];

    function update(): void {
        const { good } = order;
        const store = look(world, "supplies", { id, good, amount: order.amount });
        // Set to something else: the card is made anew.
        if (!store || store.good !== good) return;
        ({ space } = store);
        const { stock, auto } = store.goods.find((g) => g.good === good)!;
        for (const [i, g] of goods.entries()) {
            write(g.stock, amountText(g.good, store.goods[i]!.stock));
            write(g.auto, store.goods[i]!.auto ? "auto" : "");
            g.button.classList.toggle("active", g.good === good);
        }
        write(level, `${Math.round(store.inside).toLocaleString("en")} of ${store.room.toLocaleString("en")} L`);
        write(title, `Buy ${goodName(good)}`);
        write(lasts, `${(stock / perMeter(good) / landSize(world)).toFixed(1)} ${landUnit(world)}, at ${perLand(world, perMeter(good))}`);
        const { problem } = store;
        write(buy, order.amount > 0 ? `Buy · ${formatMoney(store.cost)}` : "Buy");
        buy.disabled = problem !== null;
        most.disabled = space < 1;
        write(status, problem ? `${problem}.` : "");
        status.hidden = !problem;
        box.checked = auto;
        for (const { liquid, button } of kinds) {
            const full = store.tank && liquid !== store.tank.liquid ? store.tank.problem : null;
            button.disabled = full !== null;
            button.title = full ?? `Keep ${goodName(liquid)} in it`;
        }
    }
    update();
    const share = (part: number) => `${Math.round(part * 100)}%`;
    return {
        rows: [
            ...(kinds.length ? [element("div", { className: "surface-row" }, ...kinds.map((k) => k.button))] : []),
            row("In store", level, first.shared ? "The seed of every crop is kept apart, and shares this room" : ""),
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
