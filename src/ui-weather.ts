import type { World } from "@dylanebert/shallot";
import { Dock, togglePanel } from "./dock";
import { look, type PanelData } from "./protocol";
import { element, row } from "./ui-fields";
import { icon, type IconName } from "./ui-icons";
import { dayText, type LossCause, type Outlook, type WeatherKind } from "./weather";
import { DRY, WET } from "./weather/loss";

/** What the player is told of the weather: the report in the dock, the sign in the top bar, and what it does to a field. */

const LOOKS: Record<WeatherKind, { icon: IconName; label: string }> = {
    clear: { icon: "sun", label: "Clear" },
    cloudy: { icon: "cloud", label: "Cloudy" },
    rain: { icon: "rain", label: "Rain" },
    storm: { icon: "storm", label: "Storm" },
    snow: { icon: "snow", label: "Snow" },
    frost: { icon: "frost", label: "Frost" },
};
const CAUSES: Record<LossCause, [name: string, title: string]> = {
    dry: ["Too dry", "Rain or water on the field stops it from losing more"],
    wet: ["Too wet", "Its roots stand in water. Soil that drains well suffers less"],
    frost: ["Hard frost", "Snow on the ground shields a winter crop from it"],
    storm: ["Storms", "They flatten a tall crop. Once it is harvested it is safe"],
};

const pct = (v: number) => `${Math.round(v * 100)}%`;
/** A chance as it is said: in tens, for it is not known any better, and never as if it were sure. */
const chanceText = (v: number) => `${Math.max(5, Math.min(95, Math.round(v * 10) * 10))}%`;
const degrees = (v: number) => `${v < 0 ? "−" : ""}${Math.abs(v)}°`;

/** How wet a field is, and what the weather has taken off the crop on it. */
export function weatherRows(weather: PanelData<"field">["weather"]): HTMLElement[] {
    if (!weather) return [];
    const { level, state } = weather;
    const fill = element("span", { className: "moisture-fill" });
    fill.style.width = pct(level);
    // Where it is good for a crop.
    const good = element("span", { className: "moisture-good" });
    Object.assign(good.style, { left: pct(DRY), width: pct(WET - DRY) });
    const bar = element("span", { className: "moisture-bar" }, good, fill);
    bar.dataset.state = state;
    const rows: HTMLElement[] = [
        element("div", { className: "card-section" }, "Weather"),
        element(
            "div",
            { className: "stat-row moisture", title: "Rain fills the soil, and warmth and the crop empty it. Between the marks a crop has what it needs" },
            element("span", { className: "stat-label" }, "Water in the soil"),
            bar,
            element("span", { className: "stat-value moisture-state" }, { dry: "Dry", good: "Good", wet: "Wet" }[state]),
        ),
    ];
    for (const { cause, share } of weather.lost) rows.push(row(CAUSES[cause][0], `${pct(share)} of the yield lost`, CAUSES[cause][1]));
    return rows;
}

function dayColumn(told: Outlook): HTMLElement {
    const { kind, ahead, sure, rain, chance } = told;
    const { icon: name, label } = LOOKS[kind];
    const falls = kind === "snow" ? "snow" : "rain";
    const node = element(
        "div",
        { className: `weather-day${sure ? "" : " unsure"}`, title: sure ? `${label}${rain ? `, ${rain} mm` : ""}` : `Not sure yet: ${chanceText(chance)} chance of ${falls}` },
        element("span", { className: "weather-date" }, ahead === 0 ? "Today" : dayText(told.day).replace(/^(\d+ \w{3})\w*$/, "$1")),
        icon(name),
        element("span", { className: "weather-degrees" }, `${sure ? "" : "~"}${degrees(told.temperature)}`),
        element("span", { className: "weather-rain" }, sure ? (rain ? `${rain} mm` : "–") : `${chanceText(chance)} ${falls}`),
    );
    node.dataset.kind = kind;
    return node;
}

/** The dock's Weather panel: the days ahead, and what they mean for the fields. */
export function weatherPanel(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const title = element("span", { className: "field-size weather-today" });
    const days = element("div", { className: "weather-days" });
    const notes = element("ul", { className: "warnings weather-warnings" });
    const snow = element("div", { className: "field-hint muted weather-snow" });
    const node = element(
        "div",
        { className: "sheet list-panel weather-panel", hidden: true },
        element("div", { className: "card-head" }, element("span", { className: "card-title" }, "Weather"), title),
        days,
        notes,
        snow,
        element("div", { className: "field-hint muted" }, "The first three days are sure. After that it is a chance. Nothing is harvested in rain, storm or snow."),
    );
    let shown = "";
    return {
        node,
        update() {
            const report = dock.panel === "weather" ? look(world, "weatherReport") : null;
            if (report === undefined) return;
            node.hidden = !report;
            if (!report) return;
            const { days: told, warnings: wise, snow: depth } = report;
            const lying = depth >= 0.5 ? `Snow on the ground: ${Math.max(1, Math.round(depth))} cm${depth < 4 ? ", too little to keep frost off a crop" : ""}.` : told[0]!.temperature <= 0 ? "No fresh snow lies on the ground to keep frost off the crops." : "";
            const key = JSON.stringify([told, wise, lying]);
            if (key === shown) return;
            shown = key;
            title.textContent = `${LOOKS[told[0]!.kind].label}, ${degrees(told[0]!.temperature)}`;
            days.replaceChildren(...told.map(dayColumn));
            notes.replaceChildren(...wise.map((text) => element("li", {}, text)));
            notes.hidden = !wise.length;
            snow.textContent = lying;
            snow.hidden = !lying;
        },
    };
}

/** Today's weather for the top bar. It opens the report. */
export function weatherSign(world: World): { node: HTMLElement; update(): void } {
    const node = element("button", { className: "button speed top-weather" });
    node.addEventListener("click", () => togglePanel(world, "weather"));
    let shown = "";
    return {
        node,
        update() {
            const now = look(world, "weather");
            node.hidden = !now;
            if (!now) return;
            const { kind, temperature, rain } = now;
            const key = `${kind}${temperature}:${rain}`;
            if (key === shown) return;
            shown = key;
            const { icon: name, label } = LOOKS[kind];
            node.title = `${label}, ${degrees(temperature)}${rain ? `, ${rain} mm` : ""}. Open the weather report`;
            node.dataset.kind = kind;
            node.replaceChildren(icon(name), element("span", {}, degrees(temperature)));
        },
    };
}
