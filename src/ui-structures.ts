import type { World } from "@dylanebert/shallot";
import { look, type PanelData, send } from "./protocol";
import { ROAD_TYPES } from "./roads";
import { pick, picked } from "./selection";
import { openShop } from "./shop";
import { type BayFilter, FILTER_TREE, type FilterNode, filterText, nodeState, withNode } from "./structures";
import { deleteButton, element, outdated, row } from "./ui-fields";
import { swatch } from "./ui-vehicle";

type Kept = PanelData<"parking">;

export const filterOf = (models: readonly string[] | null): BayFilter => models && new Set(models);

/** Tick boxes for what a bay is for, from everything down to single models. What is too big for it can't be ticked. */
function filterChoice(world: World, parking: Kept, bay: number): HTMLElement {
    const filter = filterOf(parking.bays[bay]!.filter);
    const fitting = new Set(parking.bays[bay]!.fitting);
    const line = (node: FilterNode, depth: number): HTMLElement[] => {
        // Only what fits counts, so that a group is ticked once all of it that can be is.
        const within: FilterNode = { ...node, models: node.models.filter((model) => fitting.has(model)) };
        const fits = within.models.length > 0;
        const state = fits ? nodeState(filter, within) : "none";
        const box = element("input", { type: "checkbox", checked: state === "all", indeterminate: state === "some", disabled: !fits });
        box.addEventListener("change", () => {
            const models = withNode(filter, node, box.checked);
            send(world, { type: "setFilter", parking: parking.id, bay, models: models && [...models] });
        });
        const label = element("label", { className: `filter-row${fits ? "" : " too-big"}`, title: fits ? "" : "Too big for this space" }, box, node.label);
        label.style.paddingLeft = `${depth * 16}px`;
        return [label, ...node.children.flatMap((child) => line(child, depth + 1))];
    };
    const every: FilterNode = { label: "Anything", models: FILTER_TREE.flatMap((node) => node.models), children: [...FILTER_TREE] };
    return element("div", { className: "filter-choice" }, ...line(every, 0));
}

/** What is kept in each bay of a barn or the like, and what each is for: made anew where that changed. */
export function bayLines(world: World): { node: HTMLElement; update(parking: Kept): void } {
    const node = element("div", { className: "bays" });
    let statusLines: HTMLElement[] = [];
    let shown = "";
    /** the bay whose filter is being chosen, as "structure:bay" */
    let choosing = "";
    return {
        node,
        update(parking) {
            const key = JSON.stringify([parking.id, parking.bays.map(({ vehicle, ordered, filter, movedBy }) => [vehicle, ordered, filter, movedBy]), choosing]);
            if (key === shown) {
                // Grain on board changes all the time: written in place, so the card's buttons stay put.
                for (const [i, { status }] of parking.bays.entries()) if (statusLines[i]!.textContent !== status) statusLines[i]!.textContent = status;
                return;
            }
            shown = key;
            statusLines = parking.bays.map(({ status }) => element("span", { className: "bay-status" }, status));
            const lines = parking.bays.flatMap(({ vehicle, ordered, filter: models, movedBy, name: place, filterable }, bay) => {
                const cells = [
                    element("span", { className: "bay-number" }, place.match(/\d+$/)?.[0] ?? ""),
                    vehicle ? swatch(vehicle) : element("span", { className: "swatch" }),
                    element("span", { className: "bay-name" }, vehicle?.model ?? ordered ?? (place.endsWith("header") ? "No header" : "Empty")),
                    statusLines[bay]!,
                ];
                let line: HTMLElement;
                if (vehicle) {
                    line = element("button", { className: "bay-row", title: "Show its stats" }, ...cells);
                    line.addEventListener("click", () => pick(world, { kind: "vehicle", id: vehicle.id }));
                } else line = element("div", { className: `bay-row ${ordered ? "ordered" : "empty"}` }, ...cells);

                const own = `${parking.id}:${bay}`;
                const filter = element(
                    "button",
                    { className: `button bay-filter${choosing === own ? " active" : ""}`, title: "Choose what this space is for" },
                    `For: ${filterText(filterOf(models))}`,
                );
                filter.addEventListener("click", () => (choosing = choosing === own ? "" : own));
                const tools = filterable ? [filter] : [];
                if (!vehicle && !ordered) {
                    const buy = element("button", { className: "button bay-buy", title: "Open the shop for this space" }, "Buy");
                    buy.addEventListener("click", () => openShop(world, { parking: parking.id, bay }));
                    tools.push(buy);
                }
                return [
                    line,
                    ...(tools.length ? [element("div", { className: "bay-tools" }, ...tools)] : []),
                    ...(movedBy !== null
                        ? [element("div", { className: "field-hint harvest-hint" }, movedBy ? `It moves once another space for it and a ${movedBy} are free.` : "It moves once another space for it is free.")]
                        : []),
                    ...(filterable && choosing === own ? [filterChoice(world, parking, bay)] : []),
                ];
            });
            node.replaceChildren(...lines);
        },
    };
}

/** The card for the selected barn or parking space: what is in each bay, and what each is for. */
export function structureCard(world: World): { node: HTMLElement; update(): void } {
    const node = element("div", { className: "field-card structure-card" });
    node.hidden = true;
    const bays = bayLines(world);
    let shown = "";
    return {
        node,
        update() {
            const id = picked(world, "structure");
            const kept = id ? look(world, "parking", { id }) : null;
            // What has more to show has a card of its own.
            const parking = kept?.apart ? null : kept;
            if (outdated(node, id, parking)) shown = "";
            if (parking === undefined) return;
            if (parking) bays.update(parking);
            const key = JSON.stringify(parking && { ...parking, bays: parking.bays.map(({ vehicle, ordered, filterable }) => [!vehicle && !ordered, filterable]) });
            if (key === shown) return;
            shown = key;
            node.hidden = !parking;
            if (!parking) return;

            const name = element("input", { className: "control-input field-title", value: parking.name, maxLength: 40 });
            name.style.borderColor = "#9b3324";
            name.addEventListener("change", () => send(world, { type: "renameBuilding", building: id, name: name.value }));
            name.addEventListener("keydown", (event) => {
                if (event.key === "Enter") name.blur();
            });
            const { problem } = parking;
            const remove = deleteButton(world, `structure ${parking.id}`, "Delete this and what is parked in it", () => send(world, { type: "demolish", building: id }));
            remove.disabled = problem !== null;
            if (problem) remove.title = problem;
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => pick(world, null));

            const used = parking.bays.filter(({ vehicle, ordered }) => vehicle || ordered).length;
            node.replaceChildren(
                element("div", { className: "card-head" }, name, remove, close),
                ...(parking.unfinished
                    ? [element("div", { className: "field-hint muted" }, "Under construction. What you order now comes when it is finished, or later if it takes longer.")]
                    : []),
                element("div", { className: "card-section" }, parking.bays.length > 1 ? `${parking.bays.every(({ filterable }) => filterable) ? "Bays" : "Places"} · ${used} of ${parking.bays.length} used` : parking.label),
                bays.node,
            );
        },
    };
}

/** The card for the selected road: its type and length. */
export function roadCard(world: World): { node: HTMLElement; update(): void } {
    const node = element("div", { className: "field-card road-card" });
    node.hidden = true;
    let shown = "";
    return {
        node,
        update() {
            const id = picked(world, "road");
            const road = id ? look(world, "road", { id }) : null;
            if (outdated(node, id, road)) shown = "";
            if (road === undefined) return;
            const key = JSON.stringify(road);
            if (key === shown) return;
            shown = key;
            node.hidden = !road;
            if (!road) return;
            const spec = ROAD_TYPES[road.type];
            const remove = deleteButton(world, `road ${id}`, "Delete this road", () => send(world, { type: "removeRoad", road: id }));
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => pick(world, null));
            node.replaceChildren(
                element("div", { className: "card-head" }, element("span", { className: "card-title" }, road.bridge ? "Bridge" : spec.label), ...(road.public ? [] : [remove]), close),
                ...(road.public ? [row("Owner", "Public")] : []),
                row("Length", `${Math.round(road.length)} m`),
                row("Width", `${spec.width} m`),
                row("Surface", spec.surface === "asphalt" ? "Asphalt" : "Dirt"),
                row("Speed", `${Math.round(spec.speed * 100)}% of a vehicle's top speed`),
            );
        },
    };
}
