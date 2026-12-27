import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { balesText } from "./bales";
import { deleteRoad, ROAD_TYPES, Roads } from "./roads";
import { amountText } from "./goods";
import { misplaced } from "./relocate";
import { openShop } from "./shop";
import {
    deleteProblem,
    deleteStructure,
    FILTER_TREE,
    type FilterNode,
    filterText,
    homeParking,
    modelsFor,
    nodeState,
    Parking,
    renameStructure,
    setFilter,
    Structures,
    type VehicleOrder,
    withNode,
} from "./structures";
import { Clock, durationText, MONTH } from "./economy/clock";
import { deleteButton, element, row } from "./ui-fields";
import { BaleTrailer, cargoOf, Harvester, Implement, suppliesIn, type Vehicle, vehicleActivity, Vehicles, vehicleStats } from "./vehicles";
import { Intake } from "./planning/intake";
import { driverOf } from "./workers";

/** What a vehicle is doing, and the goods or bales on board. */
export function machineStatus(vehicle: Vehicle): string {
    const task = vehicleActivity(vehicle);
    if (vehicle instanceof BaleTrailer && vehicle.count > 0) return `${task} · ${balesText(vehicle.count, vehicle)}`;
    const { good, amount } = vehicle instanceof Harvester ? { good: vehicle.crop, amount: vehicle.grain } : (cargoOf(vehicle) ?? suppliesIn(vehicle) ?? { good: "wheat", amount: 0 } as const);
    return Math.round(amount) > 0 ? `${task} · ${amountText(good, amount)}` : task;
}

const hex = ([r, g, b]: readonly number[]) =>
    `rgb(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)})`;

/** A square in a vehicle's color. */
export function swatch(vehicle: Vehicle): HTMLElement {
    const node = element("span", { className: "swatch" });
    node.style.background = hex(vehicle.color);
    return node;
}

/** A vehicle's stats, with who drives it. */
function cardSections(world: World, vehicle: Vehicle): ReturnType<typeof vehicleStats> {
    const [now, ...rest] = vehicleStats(vehicle);
    if (vehicle instanceof Implement || world.resource(Intake).sandbox) return [now!, ...rest];
    const driver = driverOf(world, vehicle) ?? (vehicle.task === null ? "–" : "Waiting for one");
    return [{ ...now!, rows: [...now!.rows, ["Driver", driver]] }, ...rest];
}

/** The card for the selected vehicle, picked on the map or in the card of where it is kept: what it is doing, and its stats. */
export function vehicleCard(world: World): { node: HTMLElement; update(): void } {
    const vehicles = world.resource(Vehicles);
    const structures = world.resource(Structures);
    const node = element("div", { className: "field-card vehicle-card" });
    node.hidden = true;
    let shown = "";
    /** the value cells, rewritten as the vehicle drives without rebuilding the card */
    let values: HTMLElement[] = [];
    return {
        node,
        update() {
            const vehicle = vehicles.list.find((v) => v.id === vehicles.selected);
            const sections = vehicle ? cardSections(world, vehicle) : [];
            // The name of where it is kept can change.
            const key = `${vehicle?.id ?? 0}:${structures.version}`;
            if (key === shown) {
                const texts = sections.flatMap((section) => section.rows.map(([, value]) => value));
                for (const [i, text] of texts.entries()) if (values[i]!.textContent !== text) values[i]!.textContent = text;
                return;
            }
            shown = key;
            node.hidden = !vehicle;
            values = [];
            if (!vehicle) return;

            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => select(world, null));
            const rows = sections.flatMap(({ title, rows }) => [
                element("div", { className: "card-section" }, title),
                ...rows.map(([label, text]) => {
                    const value = element("span", {}, text);
                    values.push(value);
                    return row(label, value);
                }),
            ]);
            const parking = homeParking(world, vehicle);
            const home: HTMLElement[] = [];
            if (parking) {
                const open = element("button", { className: "button", title: "Show where it is kept" }, parking.name);
                open.addEventListener("click", () => select(world, { kind: "structure", id: parking.id }));
                home.push(element("div", { className: "card-section" }, "Kept in"), open);
            }
            node.replaceChildren(
                element("div", { className: "card-head" }, swatch(vehicle), element("span", { className: "card-title" }, vehicle.model), close),
                ...rows,
                ...home,
            );
        },
    };
}

/** Tick boxes for what a bay is for, from everything down to single models. What is too big for it can't be ticked. */
function filterChoice(world: World, parking: Parking, bay: number): HTMLElement {
    const filter = parking.filters[bay]!;
    const fitting = new Set(modelsFor(parking));
    const line = (node: FilterNode, depth: number): HTMLElement[] => {
        // Only what fits counts, so that a group is ticked once all of it that can be is.
        const within: FilterNode = { ...node, models: node.models.filter((model) => fitting.has(model)) };
        const fits = within.models.length > 0;
        const state = fits ? nodeState(filter, within) : "none";
        const box = element("input", { type: "checkbox", checked: state === "all", indeterminate: state === "some", disabled: !fits });
        box.addEventListener("change", () => setFilter(world, { parking, bay }, withNode(filter, node, box.checked)));
        const label = element("label", { className: `filter-row${fits ? "" : " too-big"}`, title: fits ? "" : "Too big for this space" }, box, node.label);
        label.style.paddingLeft = `${depth * 16}px`;
        return [label, ...node.children.flatMap((child) => line(child, depth + 1))];
    };
    const every: FilterNode = { label: "Anything", models: FILTER_TREE.flatMap((node) => node.models), children: [...FILTER_TREE] };
    return element("div", { className: "filter-choice" }, ...line(every, 0));
}

/** The card for the selected barn or parking space: what is in each bay, and what each is for. */
export function structureCard(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Structures);
    const node = element("div", { className: "field-card structure-card" });
    node.hidden = true;
    let statusLines: HTMLElement[] = [];
    let shown = "";
    /** the bay whose filter is being chosen, as "structure:bay" */
    let choosing = "";
    const arrival = (order: VehicleOrder) => {
        const left = order.arrives - world.resource(Clock).elapsed;
        return left > 0 ? `Arrives in ${durationText(left / MONTH)}` : "On its way";
    };
    /** What each bay's machine is doing, or when it comes. */
    const bayTexts = (parking: Parking) =>
        parking.bays.map((vehicle, i) => {
            const order = parking.orders[i];
            return vehicle ? machineStatus(vehicle) : order ? arrival(order) : "";
        });
    return {
        node,
        update() {
            const structure = state.list.find((s) => s.id === state.selected);
            const parking = structure instanceof Parking ? structure : null;
            const tasks = parking ? parking.bays.map((v) => v?.task ?? "").join("|") : "";
            const key = `${state.selected}:${state.version}:${tasks}:${choosing}`;
            // Grain on board changes all the time: written in place, so the card's buttons stay put.
            if (parking && key === shown)
                bayTexts(parking).forEach((text, i) => {
                    const line = statusLines[i];
                    if (line && line.textContent !== text) line.textContent = text;
                });
            if (key === shown) return;
            shown = key;
            node.hidden = !parking;
            if (!parking) return;

            const name = element("input", { className: "control-input field-title", value: parking.name, maxLength: 40 });
            name.style.borderColor = "#9b3324";
            name.addEventListener("change", () => renameStructure(world, parking.id, name.value));
            name.addEventListener("keydown", (event) => {
                if (event.key === "Enter") name.blur();
            });
            const problem = deleteProblem(world, parking.id);
            const remove = deleteButton(world, `structure ${parking.id}`, "Delete this and what is parked in it", () => deleteStructure(world, parking.id));
            remove.disabled = problem !== null;
            if (problem) remove.title = problem;
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => select(world, null));

            const used = parking.bays.filter((v, i) => v || parking.orders[i]).length;
            statusLines = bayTexts(parking).map((text) => element("span", { className: "bay-status" }, text));
            const bays = parking.bays.flatMap((vehicle, bay) => {
                const order = parking.orders[bay];
                const cells = [
                    element("span", { className: "bay-number" }, String(bay + 1)),
                    vehicle ? swatch(vehicle) : element("span", { className: "swatch" }),
                    element("span", { className: "bay-name" }, vehicle ? vehicle.model : order ? new order.Model().model : "Empty"),
                    statusLines[bay]!,
                ];
                let line: HTMLElement;
                if (vehicle) {
                    line = element("button", { className: "bay-row", title: "Show its stats" }, ...cells);
                    line.addEventListener("click", () => select(world, { kind: "vehicle", id: vehicle.id }));
                } else line = element("div", { className: `bay-row ${order ? "ordered" : "empty"}` }, ...cells);

                const id = `${parking.id}:${bay}`;
                const filter = element(
                    "button",
                    { className: `button bay-filter${choosing === id ? " active" : ""}`, title: "Choose what this space is for" },
                    `For: ${filterText(parking.filters[bay]!)}`,
                );
                filter.addEventListener("click", () => (choosing = choosing === id ? "" : id));
                const tools = [filter];
                if (!vehicle && !order) {
                    const buy = element("button", { className: "button bay-buy", title: "Open the shop for this space" }, "Buy");
                    buy.addEventListener("click", () => openShop(world, { parking, bay }));
                    tools.push(buy);
                }
                return [
                    line,
                    element("div", { className: "bay-tools" }, ...tools),
                    ...(misplaced({ parking, bay })
                        ? [element("div", { className: "field-hint harvest-hint" }, vehicle instanceof Implement ? `It moves once another space for it and a ${vehicle.noseIn ? "combine" : "tractor"} are free.` : "It moves once another space for it is free.")]
                        : []),
                    ...(choosing === id ? [filterChoice(world, parking, bay)] : []),
                ];
            });
            node.replaceChildren(
                element("div", { className: "card-head" }, name, remove, close),
                ...(parking.construction !== null
                    ? [element("div", { className: "field-hint muted" }, "Under construction. What you order now comes when it is finished, or later if it takes longer.")]
                    : []),
                element("div", { className: "card-section" }, parking.bayCount > 1 ? `Bays · ${used} of ${parking.bayCount} used` : parking.label),
                ...bays,
            );
        },
    };
}

/** The card for the selected road: its type and length. */
export function roadCard(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Roads);
    const node = element("div", { className: "field-card road-card" });
    node.hidden = true;
    let shown = "";
    return {
        node,
        update() {
            const key = `${state.selected}:${state.version}:${state.graph.version}`;
            if (key === shown) return;
            shown = key;
            const road = state.graph.roads.get(state.selected);
            node.hidden = !road;
            if (!road) return;
            const spec = ROAD_TYPES[road.type];
            const remove = deleteButton(world, `road ${road.id}`, "Delete this road", () => deleteRoad(world, road.id));
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => select(world, null));
            node.replaceChildren(
                element("div", { className: "card-head" }, element("span", { className: "card-title" }, road.bridge ? "Bridge" : spec.label), ...(road.public ? [] : [remove]), close),
                ...(road.public ? [row("Owner", "Public")] : []),
                row("Length", `${Math.round(state.graph.roadLength(road.id))} m`),
                row("Width", `${spec.width} m`),
                row("Surface", spec.surface === "asphalt" ? "Asphalt" : "Dirt"),
                row("Speed", `${Math.round(spec.speed * 100)}% of a vehicle's top speed`),
            );
        },
    };
}
