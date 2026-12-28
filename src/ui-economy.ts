import type { World } from "@dylanebert/shallot";
import { Clock, dateText, realSpeed, SPEEDS, today } from "./economy/clock";
import { formatMoney, Money } from "./economy/money";
import { Intake } from "./planning";
import { seasonName } from "./seasons";
import { element } from "./ui-fields";
import { weatherSign } from "./ui-weather";

/** The bar along the top: the date, how fast time goes, and the money. */
export function economyBar(world: World): { node: HTMLElement; update(): void } {
    const clock = world.resource(Clock);
    const money = world.resource(Money);
    const date = element("span", { className: "top-date" });
    const balance = element("span", { className: "top-money", title: "Money" });
    const pause = element("button", { className: "button speed", title: "Pause (Space)" }, "❚❚");
    pause.addEventListener("click", () => (clock.paused = !clock.paused));
    const speeds = SPEEDS.map((speed) => {
        const button = element("button", { className: "button speed", title: `Time at ${speed}× speed` }, `${speed}×`);
        button.addEventListener("click", () => Object.assign(clock, { speed, paused: false }));
        return { speed, button };
    });
    const real = element("span", { className: "real-speed", title: "Your computer can't simulate the farm any faster" });
    const weather = weatherSign(world);
    const node = element("div", { className: "top-bar" }, date, weather.node, element("div", { className: "speeds" }, pause, ...speeds.map((s) => s.button), real), balance);
    // In the sandbox everything is built at once and for free.
    balance.hidden = world.resource(Intake).sandbox;
    let shown = "";
    return {
        node,
        update() {
            weather.update();
            const pace = realSpeed(world);
            const key = [dateText(clock.elapsed), clock.paused, clock.speed, pace, Math.round(money.balance)].join("|");
            if (key === shown) return;
            shown = key;
            date.textContent = `${dateText(clock.elapsed)} · ${seasonName(today(world))}`;
            balance.textContent = formatMoney(money.balance);
            balance.classList.toggle("short", Math.round(money.balance) < 0);
            pause.classList.toggle("active", clock.paused);
            real.hidden = clock.paused || pace === clock.speed;
            real.textContent = `Running at ${pace}×`;
            for (const { speed, button } of speeds) button.classList.toggle("active", !clock.paused && speed === clock.speed);
        },
    };
}
