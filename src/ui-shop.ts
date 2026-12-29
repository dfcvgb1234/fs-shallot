import type { World } from "@dylanebert/shallot";
import { durationText } from "./economy/clock";
import { scaled } from "./economy/difficulty";
import { formatMoney } from "./economy/money";
import { vehiclePrice } from "./economy/prices";
import type { Bay } from "./economy/purchases";
import { look, send } from "./protocol";
import { closeCategory, closeShop, openCategory, Shop, suitsBay } from "./shop";
import { PICTURE, Pictures } from "./shop-pictures";
import { Preview } from "./shop-preview";
import { CATEGORIES, type Model, modelNamed } from "./structures";
import { keyTitle } from "./ui-keys";
import { element, row } from "./ui-fields";
import { loanButton, loanFits } from "./ui-loan";
import { type Vehicle, vehicleStats } from "./vehicles";

/** The machine sold with something more on it that goes by another, or null, and which one a machine goes by itself. */
const optionFor = (model: string): Model | null => CATEGORIES.flatMap((c) => c.Models).find((Model) => new Model().optionOf === model) ?? null;
const plainOf = ({ model, optionOf }: Vehicle): string => optionOf ?? model;

/** The shop's window: a page with the categories, and one with the machines of the category chosen, the one looked at turning in a picture with its stats, and where to keep it. */
export function shopWindow(world: World): { node: HTMLElement; update(): void } {
    const shop = world.resource(Shop);
    const sandbox = look(world, "topBar")?.sandbox ?? false;

    const canvas = element("canvas", { className: "shop-canvas" });
    world.resource(Preview).canvas = canvas;

    const tiles = CATEGORIES.map(({ category, label, group, Models, models }) => {
        const count = Models.filter((Model) => new Model().optionOf === null).length;
        const picture = element("canvas", { className: "shop-picture", ...PICTURE });
        world.resource(Pictures).wanted.push({ vehicle: new Models[0]!(), canvas: picture });
        const tile = element(
            "button",
            { className: "button shop-tile" },
            picture,
            element("span", { className: "shop-kind" }, label),
            element("span", { className: "shop-count" }, `${count} ${count === 1 ? "machine" : "machines"}`),
        );
        tile.addEventListener("click", () => openCategory(world, category));
        return { tile, group, models };
    });
    const categories = element(
        "div",
        { className: "shop-categories" },
        ...["Vehicles", "Implements"].flatMap((group) => [
            element("div", { className: "card-section" }, group),
            element("div", { className: "shop-tiles" }, ...tiles.filter((t) => t.group === group).map((t) => t.tile)),
        ]),
    );

    const entry = (Model: Model) => {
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
        return { model: vehicle.model, button, price, usual };
    };
    /** the machines of the category that is open */
    let entries: ReturnType<typeof entry>[] = [];
    const list = element("div", { className: "shop-list" });
    const heading = element("span", { className: "card-title" });
    const back = element("button", { className: "button shop-back", title: "Back to the categories (Esc)" }, "‹");
    back.addEventListener("click", () => closeCategory(world));

    const title = element("div", { className: "card-title" });
    const stats = element("div", { className: "shop-stats" });
    const place = element("select", { className: "control-input shop-bay", title: "Where it is kept" });
    const withOption = element("input", { type: "checkbox", className: "tick shop-option" });
    const optionPrice = element("span", { className: "muted" });
    const optionLine = element("label", { className: "tick-label shop-option-line", title: "It loads grain from a flat grain storage, and does all that it does without" }, withOption, "With front loader", optionPrice);
    withOption.addEventListener("change", () => {
        withOption.blur();
        const plain = plainOf(new shop.Model());
        shop.Model = (withOption.checked && optionFor(plain)) || modelNamed(plain);
        shop.version++;
    });
    const problemLine = element("div", { className: "field-hint harvest-hint shop-problem" });
    const buy = element("button", { className: "button primary shop-buy" });
    const close = keyTitle(world, element("button", { className: "button shop-close" }, "×"), "Close ({shop})");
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

    const view = element("div", { className: "shop-view" }, canvas, title, stats);
    const order = element(
        "div",
        { className: "shop-order" },
        element("label", { className: "row shop-place" }, element("span", {}, "Keep it in"), place),
        optionLine,
        problemLine,
        thanks,
        element("div", { className: "shop-buttons" }, loan, buy),
    );
    const node = element("div", { className: "shop-window" }, element("div", { className: "card-head" }, back, heading, close), categories, list, view, order);
    node.hidden = true;

    /** the category whose page was shown last, null for the page of categories, undefined before either */
    let page: typeof shop.category | undefined;
    const turnPage = () => {
        page = shop.category;
        const chosen = CATEGORIES.find((c) => c.category === page);
        heading.textContent = chosen ? `Shop · ${chosen.label}` : "Shop";
        categories.hidden = !!chosen;
        for (const part of [back, list, view, order]) part.hidden = !chosen;
        entries = (chosen?.Models ?? []).filter((Model) => new Model().optionOf === null).map(entry);
        list.replaceChildren(...entries.map((e) => e.button));
        node.scrollTop = 0;
        bought = null;
    };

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
            if (page !== shop.category) turnPage();
            if (!page) {
                const suits = suitsBay(world);
                for (const { tile, models } of tiles) {
                    const suited = models.some(suits);
                    tile.classList.toggle("unsuited", !suited);
                    tile.title = suited ? "" : "None of these may be kept in the space you chose";
                }
                shown = "";
                return;
            }
            const vehicle = new shop.Model();
            const now = look(world, "shop", { model: vehicle.model, bay: shop.bay });
            if (!now) return;
            if (now.gone) shop.bay = null;
            const key = JSON.stringify([shop.version, now]);
            if (key === shown) return;
            shown = key;

            const plain = plainOf(vehicle);
            const Option = optionFor(plain);
            optionLine.hidden = !Option;
            withOption.checked = vehicle.optionOf !== null;
            if (Option) {
                const more = scaled(vehiclePrice(new Option()), now.buying).cost - scaled(vehiclePrice(new (modelNamed(plain))()), now.buying).cost;
                optionPrice.textContent = sandbox ? "" : ` · ${formatMoney(more)}`;
            }
            for (const { model, button, price, usual } of entries) {
                button.classList.toggle("active", model === plain);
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
