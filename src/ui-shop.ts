import type { World } from "@dylanebert/shallot";
import { durationText } from "./economy/clock";
import { scaled } from "./economy/difficulty";
import { formatMoney } from "./economy/money";
import { vehiclePrice } from "./economy/prices";
import type { Bay } from "./economy/purchases";
import { look, send } from "./protocol";
import { closeShop, Shop } from "./shop";
import { Preview } from "./shop-preview";
import { type Model, PLURALS } from "./structures";
import { keyTitle } from "./ui-keys";
import { element, row } from "./ui-fields";
import { loanButton, loanFits } from "./ui-loan";
import { SHOP, vehicleStats } from "./vehicles";

/** The shop's window: what is for sale, the one looked at turning in a picture with its stats, and where to keep it. */
export function shopWindow(world: World): { node: HTMLElement; update(): void } {
    const shop = world.resource(Shop);
    const sandbox = look(world, "topBar")?.sandbox ?? false;

    const canvas = element("canvas", { className: "shop-canvas" });
    world.resource(Preview).canvas = canvas;

    const entries = SHOP.map((Model) => {
        const vehicle = new Model();
        const usual = vehiclePrice(vehicle);
        const price = element("span", { className: "shop-price" });
        const button = element(
            "button",
            { className: "button shop-item" },
            element("span", {}, vehicle.model),
            ...(sandbox ? [] : [price]),
        );
        button.addEventListener("click", () => {
            shop.Model = Model;
            shop.version++;
        });
        return { Model, button, category: vehicle.category, price, usual };
    });
    // A heading over each kind.
    const list = entries.flatMap(({ button, category }, i) =>
        category === entries[i - 1]?.category ? [button] : [element("div", { className: "shop-category" }, PLURALS[category]), button],
    );

    const title = element("div", { className: "card-title" });
    const stats = element("div", { className: "shop-stats" });
    const place = element("select", { className: "control-input shop-bay", title: "Where it is kept" });
    const problemLine = element("div", { className: "field-hint harvest-hint shop-problem" });
    const buy = element("button", { className: "button primary shop-buy" });
    const close = keyTitle(world, element("button", { className: "button shop-close" }, "×"), "Close ({shop} or Esc)");
    close.addEventListener("click", () => closeShop(world));
    /** the bays in the list, after "any" */
    let bays: Bay[] = [];
    place.addEventListener("change", () => {
        shop.bay = bays[Number(place.value) - 1] ?? null;
        shop.version++;
        place.blur();
    });
    /** the machine that was last bought here */
    let bought: Model | null = null;
    const thank = (Model: Model) => {
        bought = Model;
        // That bay is taken now: the next one goes wherever it suits.
        shop.bay = null;
        shop.version++;
    };
    buy.addEventListener("click", async () => {
        const { Model, bay } = shop;
        if ((await send(world, { type: "order", model: new Model().model, bay })) === null) thank(Model);
    });
    const loan = loanButton(world, () => {
        const { Model, bay } = shop;
        return { purchase: { what: "machine", model: new Model().model, bay }, bought: () => thank(Model) };
    });
    const thanks = element("div", { className: "field-hint shop-bought" });

    const node = element(
        "div",
        { className: "shop-window" },
        element("div", { className: "card-head" }, element("span", { className: "card-title" }, "Shop"), close),
        element("div", { className: "shop-list" }, ...list),
        element("div", { className: "shop-view" }, canvas, title, stats),
        element(
            "div",
            { className: "shop-order" },
            element("label", { className: "row shop-place" }, element("span", {}, "Keep it in"), place),
            problemLine,
            thanks,
            element("div", { className: "shop-buttons" }, loan, buy),
        ),
    );
    node.hidden = true;

    let shown = "";
    let shownModel: Model | null = null;
    return {
        node,
        update() {
            if (node.hidden === shop.open) node.hidden = !shop.open;
            if (!shop.open) {
                shown = "";
                bought = null;
                return;
            }
            const vehicle = new shop.Model();
            const now = look(world, "shop", { model: vehicle.model, bay: shop.bay });
            if (!now) return;
            if (now.gone) shop.bay = null;
            const key = JSON.stringify([shop.version, now]);
            if (key === shown) return;
            shown = key;

            for (const { Model, button, price, usual } of entries) {
                button.classList.toggle("active", Model === shop.Model);
                price.textContent = formatMoney(scaled(usual, now.buying).cost);
            }
            if (shownModel !== shop.Model) {
                shownModel = shop.Model;
                bought = null;
                title.textContent = vehicle.model;
                // What it is doing means nothing before it is bought.
                stats.replaceChildren(
                    ...vehicleStats(vehicle)
                        .filter((section) => section.title !== "Now")
                        .flatMap((section) => section.rows.map(([label, value]) => row(label, value))),
                );
            }
            const { bay } = shop;
            bays = now.bays.map(({ parking, bay }) => ({ parking, bay }));
            place.replaceChildren(
                element("option", { value: "0" }, "Any matching space"),
                ...now.bays.map(({ name }, i) => element("option", { value: String(i + 1) }, name)),
            );
            place.value = String(bay ? bays.findIndex((b) => b.parking === bay.parking && b.bay === bay.bay) + 1 : 0);

            const { problem, cost, months } = now;
            problemLine.textContent = problem ? `${problem}.` : "";
            problemLine.hidden = !problem;
            if (bought) {
                const got = new bought();
                thanks.textContent = `${got.model} ${sandbox || vehiclePrice(got).months === 0 ? "delivered to" : "ordered for"} ${now.orderedFor}.`;
            }
            thanks.hidden = !bought;
            buy.textContent = sandbox ? "Get it" : `Buy · ${formatMoney(cost)} · ${months > 0 ? `arrives in ${durationText(months)}` : "arrives at once"}`;
            buy.disabled = problem !== null;
            buy.title = problem ?? "";
            loan.hidden = !loanFits(world, cost);
            loan.disabled = now.spaceProblem !== null;
        },
    };
}
