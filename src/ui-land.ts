import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { buyPlot, buyProblem, Land, landArea, ownerName, ownPlots, PLAYER, type Plot, plotOf, saleProblem } from "./countryside/land";
import { sampleState } from "./countryside/samples";
import { attend, Auctions } from "./countryside/auction";
import { FOR_SALE, OWN, ownerColor } from "./countryside/land-view";
import { Dock } from "./dock";
import { formatMoney, Money } from "./economy/money";
import { center, type FieldStats, fieldStats, polygonArea } from "./fields";
import { RtsCamera } from "./rts-camera";
import { Terrain } from "./terrain";
import { soilNoise } from "./terrain/soil";
import { element, formatArea, row } from "./ui-fields";
import { loanButton, loanFits } from "./ui-loan";
import { sampleRow, soilMapButton, swatch } from "./ui-overlays";
import { Overlay } from "./overlays";
import { DAYS_PER_MONTH, today } from "./economy/clock";

/** Bring a piece of land into view and open its card. */
function visit(world: World, plot: Plot): void {
    const [x, z] = center(plot.points);
    Object.assign(world.resource(RtsCamera), { focusX: x, focusZ: z });
    select(world, { kind: "plot", id: plot.id });
}

/** How far a piece of land's soil sample is, as a stamp. */
function sampleTag(world: World, plot: Plot): HTMLElement {
    const state = sampleState(world, plot);
    if (state === "none") return element("span");
    const tag = element("span", { className: "tag" }, state === "lab" ? "At the lab" : "Sampled");
    if (state === "lab") tag.dataset.tone = "busy";
    return tag;
}

/** The dock's Land panel: what the player owns, and what the outlines on the map mean. */
export function landPanel(world: World): { node: HTMLElement; update(): void } {
    const land = world.resource(Land);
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
            const key = `${land.version}:${land.selected}`;
            if (node.hidden || key === shown) return;
            shown = key;
            const own = ownPlots(world);
            total.textContent = own.length ? formatArea(landArea(own)) : "";
            hint.textContent = own.length
                ? "Click any piece of land on the map for its price and soil."
                : "You own no land yet, and can only build on your own. Click a piece outlined in red to see its price and soil, and buy your first.";
            const entry = (color: number, text: string) => element("span", { className: "land-key" }, swatch(color), text);
            legend.replaceChildren(entry(OWN, "Yours"), entry(FOR_SALE, "For sale"), ...land.neighbours.map(({ id, name }) => entry(ownerColor(id), name)));
            list.replaceChildren(
                ...own.map((plot) => {
                    const line = element("button", { className: `field-row${plot.id === land.selected ? " selected" : ""}` }, swatch(OWN), element("span", { className: "field-name" }, `Plot ${plot.id}`), sampleTag(world, plot), element("span", { className: "field-size" }, formatArea(polygonArea(plot.points))));
                    line.addEventListener("click", () => visit(world, plot));
                    return line;
                }),
            );
        },
    };
}

/** The card of a piece of land: how large and how good it is, whose it is, and what it costs. */
export function plotCard(world: World): { node: HTMLElement; update(): void } {
    const land = world.resource(Land);
    const money = world.resource(Money);
    const auctions = world.resource(Auctions);
    const overlay = world.resource(Overlay);
    const node = element("div", { className: "field-card plot-card", hidden: true });
    let shown = "";
    let measured = { id: 0, version: "", stats: null as FieldStats | null };
    /** Its soil and slope: worked out once, as adding up a whole parcel takes a while. */
    const statsOf = (plot: Plot): FieldStats | null => {
        const { map, version, settled } = world.resource(Terrain);
        const on = `${version}.${settled}`;
        if (measured.id !== plot.id || measured.version !== on) measured = { id: plot.id, version: on, stats: map && fieldStats(plot.points, map, soilNoise(map.settings.seed)) };
        return measured.stats;
    };
    return {
        node,
        update() {
            const plot = plotOf(world, land.selected);
            const key = `${plot?.id}:${land.version}:${Math.round(money.balance)}:${auctions.version}:${overlay.shown}:${plot?.sampledAt ? Math.ceil((plot.sampledAt - today(world)) * DAYS_PER_MONTH) : ""}`;
            if (key === shown) return;
            shown = key;
            node.hidden = !plot;
            if (!plot) return;
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => select(world, null));
            const rows: HTMLElement[] = [element("div", { className: "card-head" }, swatch(ownerColor(plot.owner)), element("span", { className: "card-title" }, `Plot ${plot.id}`), close)];
            rows.push(row("Owner", plot.owner === PLAYER ? "You" : plot.owner === null ? "Nobody: for sale" : ownerName(world, plot.owner)));
            rows.push(row("Size", formatArea(polygonArea(plot.points))));
            rows.push(row("Can be farmed", formatArea(plot.usable), "Dry ground that isn't too steep"));
            const secret = plot.owner === PLAYER && sampleState(world, plot) !== "known";
            const stats = secret ? null : statsOf(plot);
            if (secret) rows.push(...sampleRow(world, plot));
            if (stats?.soil) {
                rows.push(row("Soil", stats.soil.texture), row("Fertility", `${stats.soil.fertility} / 100`));
                rows.push(row("Suits", stats.crops.slice(0, 2).map((c) => c.name).join(", ").toLowerCase() || "no grain well"));
                if (plot.owner === PLAYER) rows.push(soilMapButton(world));
            }
            rows.push(row(plot.owner === null ? "Price" : "Worth", element("span", { className: "plot-price" }, formatMoney(plot.price))));
            if (plot.owner === null) {
                const problem = buyProblem(world, plot.id);
                const buy = element("button", { className: "button primary buy-plot", disabled: problem !== null, title: problem ?? "" }, `Buy for ${formatMoney(plot.price)}`);
                buy.addEventListener("click", () => buyPlot(world, plot.id));
                rows.push(buy);
                if (loanFits(world, plot.price))
                    rows.push(
                        loanButton(world, () => ({
                            label: `plot ${plot.id}`,
                            kind: "property",
                            cost: () => plot.price,
                            problem: () => saleProblem(world, plot.id),
                            buy: (loan) => buyPlot(world, plot.id, loan),
                        })),
                    );
                if (problem) rows.push(element("div", { className: "field-hint harvest-hint" }, `${problem}.`));
            }
            const { coming } = auctions;
            if (coming?.plot === plot.id) {
                const go = element("button", { className: `button buy-plot${coming.attending ? " active" : " primary"}` }, coming.attending ? "You will be at its auction" : "Attend its auction");
                go.addEventListener("click", () => attend(world, !coming.attending));
                rows.push(go);
            } else if (plot.owner) rows.push(element("div", { className: "field-hint muted" }, "Neighbours put a piece of land up for auction now and then."));
            node.replaceChildren(...rows);
        },
    };
}
