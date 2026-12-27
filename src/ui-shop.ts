import type { World } from "@dylanebert/shallot";
import { durationText } from "./economy/clock";
import { formatMoney, Money } from "./economy/money";
import { vehiclePrice } from "./economy/prices";
import { Intake } from "./planning/intake";
import { closeShop, Shop } from "./shop";
import { Preview } from "./shop-preview";
import { type BayRef, filterText, type Model, openBays, orderProblem, orderVehicle, PLURALS, spaceProblem, Structures } from "./structures";
import { element, row } from "./ui-fields";
import { loanButton, loanFits } from "./ui-loan";
import { SHOP, vehicleStats } from "./vehicles";

/** What the choice of a bay calls it. */
function bayName({ parking, bay }: BayRef): string {
    const name = parking.bayCount > 1 ? `${parking.name}, bay ${bay + 1}` : parking.name;
    const filter = parking.filters[bay]!;
    return `${name}${filter ? ` · for ${filterText(filter).toLowerCase()}` : ""}${parking.construction !== null ? " · being built" : ""}`;
}

/** The shop's window: what is for sale, the one looked at turning in a picture with its stats, and where to keep it. */
export function shopWindow(world: World): { node: HTMLElement; update(): void } {
    const shop = world.resource(Shop);
    const { sandbox } = world.resource(Intake);

    const canvas = element("canvas", { className: "shop-canvas" });
    world.resource(Preview).canvas = canvas;

    const entries = SHOP.map((Model) => {
        const vehicle = new Model();
        const price = vehiclePrice(vehicle).cost;
        const button = element(
            "button",
            { className: "button shop-item" },
            element("span", {}, vehicle.model),
            ...(sandbox ? [] : [element("span", { className: "shop-price" }, formatMoney(price))]),
        );
        button.addEventListener("click", () => {
            shop.Model = Model;
            shop.version++;
        });
        return { Model, button, category: vehicle.category };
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
    const close = element("button", { className: "button shop-close", title: "Close (V or Esc)" }, "×");
    close.addEventListener("click", () => closeShop(world));
    /** the bays in the list, after "any" */
    let bays: BayRef[] = [];
    place.addEventListener("change", () => {
        shop.bay = bays[Number(place.value) - 1] ?? null;
        shop.version++;
        place.blur();
    });
    /** what was last bought, and where it goes */
    let bought = "";
    const order = (Model: Model, bay: BayRef | null, loan?: number): boolean => {
        const vehicle = new Model();
        const ref = orderVehicle(world, Model, bay, Math.random, loan);
        if (!ref) return false;
        const { months } = vehiclePrice(vehicle);
        const name = ref.parking.bayCount > 1 ? `bay ${ref.bay + 1} of ${ref.parking.name}` : ref.parking.name;
        bought = `${vehicle.model} ${sandbox || months === 0 ? "delivered to" : "ordered for"} ${name}.`;
        // That bay is taken now: the next one goes wherever it suits.
        shop.bay = null;
        shop.version++;
        return true;
    };
    buy.addEventListener("click", () => order(shop.Model, shop.bay));
    const loan = loanButton(world, () => {
        const { Model, bay } = shop;
        const vehicle = new Model();
        return {
            label: `a ${vehicle.model.toLowerCase()}`,
            kind: "machine",
            cost: () => vehiclePrice(vehicle).cost,
            problem: () => spaceProblem(world, Model, bay),
            buy: (id) => order(Model, bay, id),
        };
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
                shown = bought = "";
                return;
            }
            const problem = orderProblem(world, shop.Model, shop.bay);
            // Bays free up as machines drive out of them.
            const vehicle = new shop.Model();
            const open = openBays(world, vehicle);
            const ids = open.map(({ parking, bay }) => `${parking.id}.${bay}`).join(",");
            const key = [shop.version, world.resource(Structures).version, Math.round(world.resource(Money).balance), problem, ids].join("|");
            if (key === shown) return;
            shown = key;

            for (const { Model, button } of entries) button.classList.toggle("active", Model === shop.Model);
            if (shownModel !== shop.Model) {
                shownModel = shop.Model;
                bought = "";
                title.textContent = vehicle.model;
                // What it is doing means nothing before it is bought.
                stats.replaceChildren(
                    ...vehicleStats(vehicle)
                        .filter((section) => section.title !== "Now")
                        .flatMap((section) => section.rows.map(([label, value]) => row(label, value))),
                );
            }
            // A bay it was opened for stays in the list even where it won't do, with the reason below.
            const { bay } = shop;
            const same = (a: BayRef, b: BayRef) => a.parking === b.parking && a.bay === b.bay;
            bays = bay && !open.some((ref) => same(ref, bay)) ? [bay, ...open] : open;
            place.replaceChildren(
                element("option", { value: "0" }, "Any matching space"),
                ...bays.map((ref, i) => element("option", { value: String(i + 1) }, bayName(ref))),
            );
            place.value = String(bay ? bays.findIndex((ref) => same(ref, bay)) + 1 : 0);

            problemLine.textContent = problem ? `${problem}.` : "";
            problemLine.hidden = !problem;
            thanks.textContent = bought;
            thanks.hidden = !bought;
            const { cost, months } = vehiclePrice(vehicle);
            buy.textContent = sandbox ? "Get it" : `Buy · ${formatMoney(cost)} · ${months > 0 ? `arrives in ${durationText(months)}` : "arrives at once"}`;
            buy.disabled = problem !== null;
            buy.title = problem ?? "";
            loan.hidden = !loanFits(world, cost);
            loan.disabled = spaceProblem(world, shop.Model, shop.bay) !== null;
        },
    };
}
