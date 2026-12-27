import type { World } from "@dylanebert/shallot";
import { Land, ownPlots, type Plot } from "./countryside/land";
import { priceOfSample, sampledPlots, sampleProblem, sampleState, takeSample } from "./countryside/samples";
import { Dock } from "./dock";
import { durationText, today } from "./economy/clock";
import { formatMoney } from "./economy/money";
import { Fields } from "./fields";
import { CROP_TYPES, CROPS, sowMonths } from "./fields/crop-types";
import { CROP_RAMP, LEAST_YIELD, Overlay, type OverlayKind, overlayText, SOIL_COLORS, soilTypesFound } from "./overlays";
import { Terrain } from "./terrain";
import { element, row } from "./ui-fields";

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

export function swatch(color: number): HTMLElement {
    const node = element("span", { className: "swatch" });
    node.style.background = hex(color);
    return node;
}

/** In place of what isn't known of a piece of land's soil: when the results come, or the button that has it sampled. */
export function sampleRow(world: World, plot: Plot): HTMLElement[] {
    if (sampleState(world, plot) === "lab") return [row("Soil sample", `Results in ${durationText(plot.sampledAt! - today(world))}`, `The sample of plot ${plot.id} is at the laboratory`)];
    const problem = sampleProblem(world, plot.id);
    const { cost, months } = priceOfSample(plot);
    const button = element(
        "button",
        { className: "button primary take-sample", disabled: problem !== null, title: problem ?? `One sample does for all of the plot. The results take ${durationText(months)}` },
        `Sample the soil of plot ${plot.id} · ${formatMoney(cost)}`,
    );
    button.addEventListener("click", () => takeSample(world, plot.id));
    return [row("Soil", "Not known yet"), button, ...(problem ? [element("div", { className: "field-hint harvest-hint" }, `${problem}.`)] : [])];
}

/** Turns the map of soil types on and off. */
export function soilMapButton(world: World): HTMLElement {
    const overlay = world.resource(Overlay);
    const on = overlay.shown === "soil";
    const button = element("button", { className: `button soil-map${on ? " active" : ""}`, title: "More of these under Overlays" }, on ? "Hide the soil types" : "Show the soil types on the map");
    button.addEventListener("click", () => (overlay.shown = on ? null : "soil"));
    return button;
}

/** The dock's Overlays panel: what to lay over the player's sampled land, and what its colors mean. */
export function overlaysPanel(world: World): { node: HTMLElement; update(): void } {
    const overlay = world.resource(Overlay);
    const dock = world.resource(Dock);
    const land = world.resource(Land);
    const terrain = world.resource(Terrain);
    const fields = world.resource(Fields);
    const kinds: [OverlayKind | null, string][] = [[null, "None"], ["soil", "Soil types"], ...CROPS.map((crop): [OverlayKind, string] => [crop, CROP_TYPES[crop].name])];
    const choices = kinds.map(([kind, label]) => {
        const button = element("button", { className: "button overlay-choice" }, label);
        button.addEventListener("click", () => (overlay.shown = kind));
        return { kind, button };
    });
    const hint = element("div", { className: "hint overlay-hint" });
    const legend = element("div", { className: "land-legend overlay-legend" });
    const here = element("div", { className: "overlay-here" });
    const node = element(
        "div",
        { className: "sheet list-panel overlays-panel", hidden: true },
        element("div", { className: "card-head" }, element("span", { className: "card-title" }, "Overlays")),
        element("div", { className: "overlay-choices" }, ...choices.map((c) => c.button)),
        hint,
        legend,
        here,
    );
    const ramp = () => {
        const bar = element("span", { className: "ramp-bar" });
        bar.style.background = `linear-gradient(90deg, ${CROP_RAMP.map(hex).join(", ")})`;
        return element("div", { className: "ramp" }, `Poor · ${Math.round(LEAST_YIELD * 100)}%`, bar, "Best · 100%");
    };
    let shown = "";
    return {
        node,
        update() {
            node.hidden = dock.panel !== "overlays";
            if (node.hidden) return;
            const { shown: kind } = overlay;
            const [own, sampled] = [ownPlots(world), sampledPlots(world)];
            const at = fields.cursor;
            const text = at && overlayText(world, at[0], at[2]);
            const spot = !kind || !sampled.length ? "" : text ? `Under the mouse: ${text}` : "Point at your sampled land to read it.";
            if (here.textContent !== spot) here.textContent = spot;
            here.classList.toggle("muted", !text);
            const key = [kind, land.version, terrain.version, terrain.settled, sampled.length].join();
            if (key === shown) return;
            shown = key;
            for (const choice of choices) choice.button.classList.toggle("active", choice.kind === kind);
            const count = `${sampled.length} of your ${own.length} plot${own.length === 1 ? "" : "s"} sampled.`;
            const lab = own.some((plot) => sampleState(world, plot) === "lab");
            hint.textContent = !own.length
                ? "Overlays show the soil of your own land. Buy some from the Land panel first."
                : !sampled.length
                  ? lab
                      ? "The soil sample is at the laboratory. The map shows it once the results are in."
                      : "Nothing is known of your soil yet. Open the Land panel, pick one of your plots and have its soil sampled."
                  : kind === null
                    ? `${count} Choose what to show on them.`
                    : kind === "soil"
                      ? count
                      : `${count} The lighter, the more ${CROP_TYPES[kind].grain} the ground gives. Sow in ${sowMonths(kind)}.`;
            const entries = kind === "soil" ? soilTypesFound(world).map((type) => element("span", { className: "land-key" }, swatch(SOIL_COLORS[type]), type)) : [ramp()];
            legend.replaceChildren(...(kind && sampled.length ? entries : []));
        },
    };
}
