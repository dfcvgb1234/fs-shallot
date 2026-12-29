import type { World } from "@dylanebert/shallot";
import { Dock, type DockPanel, togglePanel, togglePlan } from "./dock";
import { look } from "./protocol";
import { closeShop, openShop, Shop } from "./shop";
import type { Action } from "./shortcuts";
import { element } from "./ui-fields";
import { icon, type IconName } from "./ui-icons";
import { keyCap, keyTitle } from "./ui-keys";

/** The row of buttons at the foot of the screen. Each opens a part of the farm's business. */
export function dockBar(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const shop = world.resource(Shop);
    const make = (name: IconName, label: string, title: string, press: () => void, key?: Action, className = "") => {
        const button = element("button", { className: `button dock-button ${className}`, title }, icon(name), element("span", {}, label), ...(key ? [keyCap(world, key)] : []));
        if (key) keyTitle(world, button, `${title} ({${key}})`);
        button.addEventListener("click", press);
        return button;
    };
    const panel = (name: DockPanel, label: string, title: string, key?: Action) => ({
        name,
        button: make(name, label, title, () => togglePanel(world, name), key, `${name}-toggle`),
    });
    const panels = [
        panel("build", "Build", "Fields, roads, buildings, fences, plants and earthworks", "build"),
        panel("fields", "Fields", "Your fields and what grows on them"),
        panel("machines", "Machines", "Your machines, what they are doing, and who drives them"),
        panel("land", "Land", "Who owns what, and land to buy"),
        panel("overlays", "Overlays", "The soil of your land, and where each crop does best"),
        panel("contracts", "Contracts", "Work for your neighbours, and what markets ask for"),
        panel("bank", "Bank", "What your farm is worth, your credit and your loans"),
        panel("weather", "Weather", "The days ahead, and what they mean for your fields"),
    ];
    const buy = make("shop", "Shop", "Buy vehicles and implements", () => (shop.open ? closeShop(world) : openShop(world)), "shop", "shop-toggle");
    const plan = make("plan", "Plan", "What you have planned, and its price", () => togglePlan(world), undefined, "plan-toggle");
    const count = element("span", { className: "dock-count" });
    plan.append(count);
    const node = element("div", { className: "dock" }, ...panels.map((p) => p.button), buy, plan);
    const offers = element("span", { className: "dock-count contracts-count", title: "New offers" });
    panels.find((p) => p.name === "contracts")!.button.append(offers);
    let shown = "";
    return {
        node,
        update() {
            const farm = look(world, "dock");
            if (!farm) return;
            const key = [dock.panel, shop.open, JSON.stringify(farm)].join();
            if (key === shown) return;
            shown = key;
            const { planning, planned, sandbox, land, weather, offers: fresh } = farm;
            // In the sandbox everything is built at once and for free.
            plan.hidden = sandbox;
            for (const { name, button } of panels) {
                button.classList.toggle("active", dock.panel === name);
                button.hidden = ((name === "land" || name === "overlays" || name === "contracts") && !land) || (name === "bank" && sandbox) || (name === "weather" && !weather);
            }
            offers.textContent = String(fresh);
            offers.hidden = fresh === 0;
            buy.classList.toggle("active", shop.open);
            plan.classList.toggle("active", planning);
            count.textContent = String(planned);
            count.title = "Things in the plan";
            count.hidden = planned === 0;
        },
    };
}
