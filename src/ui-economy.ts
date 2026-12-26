import type { World } from "@dylanebert/shallot";
import { leavePlanning } from "./build";
import { Clock, dateText, SPEEDS, today } from "./economy/clock";
import { formatMoney, Money } from "./economy/money";
import { Intake, Planning, setPlanning } from "./planning";
import { seasonName } from "./seasons";
import { closeShop, openShop, Shop } from "./shop";
import { element } from "./ui-fields";

/** The bar along the top: the date, how fast time goes, the money, and the button that opens the plan. */
export function economyBar(world: World): { node: HTMLElement; update(): void } {
    const clock = world.resource(Clock);
    const money = world.resource(Money);
    const planning = world.resource(Planning);
    const date = element("span", { className: "top-date" });
    const balance = element("span", { className: "top-money", title: "Money" });
    const pause = element("button", { className: "button speed", title: "Pause (Space)" }, "❚❚");
    pause.addEventListener("click", () => (clock.paused = !clock.paused));
    const speeds = SPEEDS.map((speed) => {
        const button = element("button", { className: "button speed", title: `Time at ${speed}× speed` }, `${speed}×`);
        button.addEventListener("click", () => Object.assign(clock, { speed, paused: false }));
        return { speed, button };
    });
    const plan = element("button", { className: "button plan-toggle", title: "Plan buildings, roads, fields and earthworks (L)" }, "Plan ", element("kbd", {}, "L"));
    plan.addEventListener("click", () => (planning.active ? leavePlanning(world) : setPlanning(world, true)));
    const shop = world.resource(Shop);
    const buy = element("button", { className: "button shop-toggle", title: "Buy vehicles and implements (V)" }, "Shop ", element("kbd", {}, "V"));
    buy.addEventListener("click", () => (shop.open ? closeShop(world) : openShop(world)));
    const node = element("div", { className: "top-bar" }, date, element("div", { className: "speeds" }, pause, ...speeds.map((s) => s.button)), balance, buy, plan);
    // In the sandbox everything is built at once and for free.
    plan.hidden = balance.hidden = world.resource(Intake).sandbox;
    let shown = "";
    return {
        node,
        update() {
            const key = [dateText(clock.elapsed), clock.paused, clock.speed, Math.round(money.balance), planning.active, shop.open].join("|");
            if (key === shown) return;
            shown = key;
            date.textContent = `${dateText(clock.elapsed)} · ${seasonName(today(world))}`;
            balance.textContent = formatMoney(money.balance);
            pause.classList.toggle("active", clock.paused);
            for (const { speed, button } of speeds) button.classList.toggle("active", !clock.paused && speed === clock.speed);
            plan.classList.toggle("active", planning.active);
            buy.classList.toggle("active", shop.open);
        },
    };
}
