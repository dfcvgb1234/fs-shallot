import type { World } from "@dylanebert/shallot";
import { PLAYER } from "./countryside/land";
import { FOR_SALE, OWN, ownerColor } from "./countryside/land-view";
import { Dock } from "./dock";
import { formatMoney } from "./economy/money";
import { center, type Point2 } from "./fields/geometry";
import { Overlay } from "./overlays";
import { latest, look, type PanelData, send } from "./protocol";
import { RtsCamera } from "./rts-camera";
import { pick, picked } from "./selection";
import { element, outdated, row } from "./ui-fields";
import { loanButton, loanFits } from "./ui-loan";
import { sampleRow, soilMapButton, swatch } from "./ui-overlays";
import { formatArea, landUnit } from "./units";

/** Bring a piece of land into view and open its card. */
export function visitPlot(world: World, id: number, [x, z]: Point2): void {
    Object.assign(world.resource(RtsCamera), { focusX: x, focusZ: z });
    pick(world, { kind: "plot", id });
}

/** How far a piece of land's soil sample is, as a stamp. */
function sampleTag(state: PanelData<"land">["plots"][number]["sample"]): HTMLElement {
    if (state === "none") return element("span");
    const tag = element("span", { className: "tag" }, state === "lab" ? "At the lab" : "Sampled");
    if (state === "lab") tag.dataset.tone = "busy";
    return tag;
}

/** The dock's Land panel: what the player owns, and what the outlines on the map mean. */
export function landPanel(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const hint = element("div", { className: "hint land-hint" });
    const legend = element("div", { className: "land-legend" });
    const list = element("div", { className: "list-rows land-list" });
    const total = element("span", { className: "field-size land-total" });
    const node = element("div", { className: "sheet list-panel land-panel", hidden: true }, element("div", { className: "card-head" }, element("span", { className: "card-title" }, "Your land"), total), hint, legend, list);
    let shown = "";
    return {
        node,
        update() {
            node.hidden = dock.panel !== "land";
            const land = node.hidden ? null : latest(world, "land");
            if (!land) return;
            const selected = picked(world, "plot");
            const key = `${land.version}:${selected}:${landUnit(world)}`;
            if (key === shown) return;
            shown = key;
            const own = land.plots.filter(({ owner }) => owner === PLAYER);
            total.textContent = own.length ? formatArea(world, own.reduce((sum, { area }) => sum + area, 0)) : "";
            hint.textContent = own.length
                ? "Click any piece of land on the map for its price and soil."
                : "You own no land yet, and can only build on your own. Click a piece outlined in red to see its price and soil, and buy your first.";
            const entry = (color: number, text: string) => element("span", { className: "land-key" }, swatch(color), text);
            legend.replaceChildren(entry(OWN, "Yours"), entry(FOR_SALE, "For sale"), ...land.neighbours.map(({ id, name }) => entry(ownerColor(id), name)));
            list.replaceChildren(
                ...own.map(({ id, points, area, sample }) => {
                    const line = element("button", { className: `field-row${id === selected ? " selected" : ""}` }, swatch(OWN), element("span", { className: "field-name" }, `Plot ${id}`), sampleTag(sample), element("span", { className: "field-size" }, formatArea(world, area)));
                    line.addEventListener("click", () => visitPlot(world, id, center(points)));
                    return line;
                }),
            );
        },
    };
}

/** The card of a piece of land: how large and how good it is, whose it is, and what it costs. */
export function plotCard(world: World): { node: HTMLElement; update(): void } {
    const overlay = world.resource(Overlay);
    const node = element("div", { className: "field-card plot-card", hidden: true });
    let shown = "";
    return {
        node,
        update() {
            const id = picked(world, "plot");
            const plot = id ? look(world, "plot", { id }) : null;
            if (outdated(node, id, plot)) shown = "";
            if (plot === undefined) return;
            const key = `${JSON.stringify(plot)}:${overlay.shown}:${landUnit(world)}`;
            if (key === shown) return;
            shown = key;
            node.hidden = !plot;
            if (!plot) return;
            const { owner, price, problem, unknown, soil, attending } = plot;
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => pick(world, null));
            const rows: HTMLElement[] = [element("div", { className: "card-head" }, swatch(ownerColor(owner)), element("span", { className: "card-title" }, `Plot ${id}`), close)];
            rows.push(row("Owner", owner === PLAYER ? "You" : (plot.neighbour ?? "Nobody: for sale")));
            rows.push(row("Size", formatArea(world, plot.area)));
            rows.push(row("Can be farmed", formatArea(world, plot.usable), "Dry ground that isn't too steep"));
            if (unknown) rows.push(...sampleRow(world, unknown));
            if (soil) {
                rows.push(row("Soil", soil.texture), row("Fertility", `${soil.fertility} / 100`));
                rows.push(row("Suits", soil.suits.join(", ").toLowerCase() || "no grain well"));
                if (owner === PLAYER) rows.push(soilMapButton(world));
            }
            rows.push(row(owner === null ? "Price" : "Worth", element("span", { className: "plot-price" }, formatMoney(price))));
            if (owner === null) {
                const buy = element("button", { className: "button primary buy-plot", disabled: problem !== null, title: problem ?? "" }, `Buy for ${formatMoney(price)}`);
                buy.addEventListener("click", () => send(world, { type: "buyPlot", plot: id }));
                rows.push(buy);
                if (loanFits(world, price)) rows.push(loanButton(world, () => ({ purchase: { what: "plot", plot: id } })));
                if (problem) rows.push(element("div", { className: "field-hint harvest-hint" }, `${problem}.`));
            }
            if (attending !== null) {
                const go = element("button", { className: `button buy-plot${attending ? " active" : " primary"}` }, attending ? "You will be at its auction" : "Attend its auction");
                go.addEventListener("click", () => send(world, { type: "attend", going: !attending }));
                rows.push(go);
            } else if (owner) rows.push(element("div", { className: "field-hint muted" }, "Neighbours put a piece of land up for auction now and then."));
            node.replaceChildren(...rows);
        },
    };
}
