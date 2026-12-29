import type { World } from "@dylanebert/shallot";
import { calendarAt, dateText, SPEEDS } from "./economy/clock";
import { formatMoney } from "./economy/money";
import { look, send } from "./protocol";
import { seasonName } from "./seasons";
import { SPEED_KEYS } from "./shortcuts";
import { element } from "./ui-fields";
import { keyTitle } from "./ui-keys";
import { weatherSign } from "./ui-weather";

/** The bar along the top: the date, how fast time goes, and the money. */
export function economyBar(world: World): { node: HTMLElement; update(): void } {
    const date = element("span", { className: "top-date" });
    const balance = element("span", { className: "top-money", title: "Money" });
    const pause = keyTitle(world, element("button", { className: "button speed" }, "❚❚"), "Pause ({pause})");
    pause.addEventListener("click", () => send(world, { type: "pause" }));
    const speeds = SPEEDS.map((speed, i) => {
        const button = keyTitle(world, element("button", { className: "button speed" }, `${speed}×`), `Time at ${speed}× speed ({${SPEED_KEYS[i]}})`);
        button.addEventListener("click", () => send(world, { type: "speed", speed }));
        return { speed, button };
    });
    const real = element("span", { className: "real-speed", title: "Your computer can't simulate the farm any faster" });
    const weather = weatherSign(world);
    const node = element("div", { className: "top-bar" }, date, weather.node, element("div", { className: "speeds" }, pause, ...speeds.map((s) => s.button), real), balance);
    let shown = "";
    return {
        node,
        update() {
            weather.update();
            const now = look(world, "topBar");
            if (!now) return;
            const { elapsed, paused, speed: asked, pace } = now;
            const key = [dateText(elapsed), paused, asked, pace, Math.round(now.balance), now.sandbox].join("|");
            if (key === shown) return;
            shown = key;
            date.textContent = `${dateText(elapsed)} · ${seasonName(calendarAt(elapsed))}`;
            balance.textContent = formatMoney(now.balance);
            // In the sandbox everything is built at once and for free.
            balance.hidden = now.sandbox;
            balance.classList.toggle("short", Math.round(now.balance) < 0);
            pause.classList.toggle("active", paused);
            real.hidden = paused || pace === asked;
            real.textContent = `Running at ${pace}×`;
            for (const { speed, button } of speeds) button.classList.toggle("active", !paused && speed === asked);
        },
    };
}
