import type { World } from "@dylanebert/shallot";
import { hasContracts, newOffers } from "./contracts";
import { Dock, type DockPanel, togglePanel, togglePlan } from "./dock";
import { Land } from "./countryside/land";
import { Intake, Planning } from "./planning";
import { closeShop, openShop, Shop } from "./shop";
import { element } from "./ui-fields";
import { icon, type IconName } from "./ui-icons";
import { Weather } from "./weather/state";

/** The row of buttons at the foot of the screen. Each opens a part of the farm's business. */
export function dockBar(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const planning = world.resource(Planning);
    const shop = world.resource(Shop);
    const make = (name: IconName, label: string, title: string, press: () => void, key?: string, className = "") => {
        const button = element("button", { className: `button dock-button ${className}`, title: key ? `${title} (${key})` : title }, icon(name), element("span", {}, label), ...(key ? [element("kbd", {}, key)] : []));
        button.addEventListener("click", press);
        return button;
    };
    const panel = (name: DockPanel, label: string, title: string, key?: string) => ({
        name,
        button: make(name, label, title, () => togglePanel(world, name), key, `${name}-toggle`),
    });
    const panels = [
        panel("build", "Build", "Fields, roads, buildings, fences, plants and earthworks", "L"),
        panel("fields", "Fields", "Your fields and what grows on them"),
        panel("machines", "Machines", "Your machines, what they are doing, and who drives them"),
        panel("land", "Land", "Who owns what, and land to buy"),
        panel("overlays", "Overlays", "The soil of your land, and where each crop does best"),
        panel("contracts", "Contracts", "Work for your neighbours, and what markets ask for"),
        panel("bank", "Bank", "What your farm is worth, your credit and your loans"),
        panel("weather", "Weather", "The days ahead, and what they mean for your fields"),
    ];
    const buy = make("shop", "Shop", "Buy vehicles and implements", () => (shop.open ? closeShop(world) : openShop(world)), "V", "shop-toggle");
    const plan = make("plan", "Plan", "What you have planned, and its price", () => togglePlan(world), undefined, "plan-toggle");
    const count = element("span", { className: "dock-count" });
    plan.append(count);
    // In the sandbox everything is built at once and for free.
    const { sandbox } = world.resource(Intake);
    plan.hidden = sandbox;
    const node = element("div", { className: "dock" }, ...panels.map((p) => p.button), buy, plan);
    const offers = element("span", { className: "dock-count contracts-count", title: "New offers" });
    panels.find((p) => p.name === "contracts")!.button.append(offers);
    const land = world.resource(Land);
    const weather = world.resource(Weather);
    let shown = "";
    return {
        node,
        update() {
            const key = [dock.panel, planning.active, planning.items.length, shop.open, land.enforced, weather.on, newOffers(world)].join();
            if (key === shown) return;
            shown = key;
            for (const { name, button } of panels) {
                button.classList.toggle("active", dock.panel === name);
                button.hidden = ((name === "land" || name === "overlays") && !land.enforced) || (name === "contracts" && !hasContracts(world)) || (name === "bank" && sandbox) || (name === "weather" && !weather.on);
            }
            offers.textContent = String(newOffers(world));
            offers.hidden = newOffers(world) === 0;
            buy.classList.toggle("active", shop.open);
            plan.classList.toggle("active", planning.active);
            count.textContent = String(planning.items.length);
            count.title = "Things in the plan";
            count.hidden = planning.items.length === 0;
        },
    };
}
