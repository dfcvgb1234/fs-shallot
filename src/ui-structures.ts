import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { deleteRoad, ROAD_TYPES, Roads } from "./roads";
import { bedOf } from "./haul";
import {
    deleteProblem,
    deleteStructure,
    homeBarn,
    orderProblem,
    orderVehicle,
    renameStructure,
    Structures,
    VehicleBarn,
    type VehicleOrder,
} from "./structures";
import { Intake } from "./planning/intake";
import { Clock, durationText, MONTH } from "./economy/clock";
import { formatMoney, Money } from "./economy/money";
import { VEHICLE_PRICES } from "./economy/prices";
import { deleteButton, element, row } from "./ui-fields";
import { GrainTrailer, Harvester, SHOP, Tractor, VEHICLE_CATEGORIES, type Vehicle, Vehicles, vehicleStats } from "./vehicles";

/** What a vehicle is and tows. */
const describe = (vehicle: Vehicle) =>
    vehicle instanceof Tractor && vehicle.trailer ? `${vehicle.model} + ${vehicle.trailer.model.toLowerCase()}` : vehicle.model;

/** What a vehicle is doing, and the grain on board. */
function status(vehicle: Vehicle): string {
    const grain = Math.round(vehicle instanceof Harvester ? vehicle.grain : (bedOf(vehicle)?.load ?? 0));
    const task = vehicle.task ?? "Parked";
    return grain > 0 ? `${task} · ${grain.toLocaleString("en")} L` : task;
}

const hex = ([r, g, b]: readonly number[]) =>
    `rgb(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)})`;

/** A square in a vehicle's color. */
function swatch(vehicle: Vehicle): HTMLElement {
    const node = element("span", { className: "swatch" });
    node.style.background = hex(vehicle.color);
    return node;
}

/** The card for the selected vehicle, picked on the map or in its barn's card: what it is doing, and its stats. */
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
            const sections = vehicle ? vehicleStats(vehicle) : [];
            // The barn's name can change.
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
            const barn = homeBarn(world, vehicle);
            const home: HTMLElement[] = [];
            if (barn) {
                const open = element("button", { className: "button", title: "Show the barn this vehicle is kept in" }, barn.name);
                open.addEventListener("click", () => select(world, { kind: "structure", id: barn.id }));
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

/** The card for the selected barn: its bays and the vehicles it sells. */
export function structureCard(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Structures);
    const node = element("div", { className: "field-card structure-card" });
    node.hidden = true;
    let statusLines: HTMLElement[] = [];
    let shown = "";
    const arrival = (order: VehicleOrder) => {
        const left = order.arrives - world.resource(Clock).elapsed;
        return left > 0 ? `Arrives in ${durationText(left / MONTH)}` : "Waits for its tractor";
    };
    /** What each bay's vehicle is doing or when it comes, then when each trailer does. */
    const bayTexts = (barn: VehicleBarn) => [
        ...barn.bays.map((vehicle, i) => {
            const order = barn.orders[i];
            return vehicle ? status(vehicle) : order ? arrival(order) : "";
        }),
        ...barn.trailerOrders.map(arrival),
    ];
    return {
        node,
        update() {
            const structure = state.list.find((s) => s.id === state.selected);
            const barn = structure instanceof VehicleBarn ? structure : null;
            const tasks = barn ? barn.bays.map((v) => v?.task ?? "").join("|") : "";
            // What can be afforded changes the shop.
            const { balance } = world.resource(Money);
            const afford = barn ? Object.values(VEHICLE_PRICES).map(({ cost }) => balance >= cost).join() : "";
            const key = `${state.selected}:${state.version}:${tasks}:${afford}`;
            // Grain on board changes all the time: written in place, so the card's buttons stay put.
            if (barn && key === shown)
                bayTexts(barn).forEach((text, i) => {
                    const line = statusLines[i];
                    if (line && line.textContent !== text) line.textContent = text;
                });
            if (key === shown) return;
            shown = key;
            node.hidden = !barn;
            if (!barn) return;

            const name = element("input", { className: "control-input field-title", value: barn.name, maxLength: 40 });
            name.style.borderColor = "#b8432e";
            name.addEventListener("change", () => renameStructure(world, barn.id, name.value));
            name.addEventListener("keydown", (event) => {
                if (event.key === "Enter") name.blur();
            });
            const problem = deleteProblem(world, barn.id);
            const remove = deleteButton(world, `structure ${barn.id}`, "Delete this barn and the vehicles parked in it", () => deleteStructure(world, barn.id));
            remove.disabled = problem !== null;
            if (problem) remove.title = problem;
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => select(world, null));

            const head = element("div", { className: "card-head" }, name, remove, close);
            if (barn.construction !== null) {
                node.replaceChildren(head, element("div", { className: "field-hint muted" }, "Under construction. You can buy vehicles for it once it is finished."));
                return;
            }
            const used = barn.bays.filter((v, i) => v || barn.orders[i]).length;
            statusLines = bayTexts(barn).map((text) => element("span", { className: "bay-status" }, text));
            const bays = barn.bays.map((vehicle, i) => {
                const order = barn.orders[i];
                const cells = [
                    element("span", { className: "bay-number" }, String(i + 1)),
                    vehicle ? swatch(vehicle) : element("span", { className: "swatch" }),
                    element("span", { className: "bay-name" }, vehicle ? describe(vehicle) : order ? new order.Model().model : "Empty"),
                    statusLines[i]!,
                ];
                if (!vehicle) return element("div", { className: `bay-row ${order ? "ordered" : "empty"}` }, ...cells);
                const button = element("button", { className: "bay-row", title: "Show this vehicle's stats" }, ...cells);
                button.addEventListener("click", () => select(world, { kind: "vehicle", id: vehicle.id }));
                return button;
            });

            const trailers = barn.trailerOrders.map((order, i) =>
                element(
                    "div",
                    { className: "bay-row ordered" },
                    element("span", { className: "bay-number" }, "+"),
                    element("span", { className: "swatch" }),
                    element("span", { className: "bay-name" }, new order.Model().model),
                    statusLines[barn.bayCount + i]!,
                ),
            );
            const free = world.resource(Intake).sandbox;
            const shop = [...SHOP, GrainTrailer].map((Model) => {
                const { model, category } = new Model();
                const { cost, months } = VEHICLE_PRICES[category];
                const why = orderProblem(world, barn, category);
                const button = element(
                    "button",
                    { className: "button shop-item", disabled: why !== null, title: why ?? `Buy a ${model.toLowerCase()}${free ? "" : `. It is delivered in ${durationText(months)}`}` },
                    element("span", { className: "shop-model" }, model),
                    element("span", { className: "shop-price" }, free ? "Free" : formatMoney(cost)),
                    element("span", { className: "shop-category" }, `${category === "trailer" ? "For a tractor" : VEHICLE_CATEGORIES[category]}${free ? "" : ` · ${durationText(months)}`}`),
                );
                button.addEventListener("click", () => orderVehicle(world, barn, Model));
                return button;
            });
            node.replaceChildren(
                head,
                element("div", { className: "card-section" }, `Bays · ${used} of ${barn.bayCount} used`),
                ...bays,
                ...trailers,
                element("div", { className: "card-section" }, "Buy a vehicle"),
                element("div", { className: "shop" }, ...shop),
                element("div", { className: "field-hint muted" }, `${free ? "" : "Paid now, delivered later. "}A bay is kept for each; a trailer shares its tractor's.`),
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
                element("div", { className: "card-head" }, element("span", { className: "card-title" }, spec.label), remove, close),
                row("Length", `${Math.round(state.graph.roadLength(road.id))} m`),
                row("Width", `${spec.width} m`),
                row("Surface", spec.surface === "asphalt" ? "Asphalt" : "Dirt"),
                row("Speed", `${Math.round(spec.speed * 100)}% of a vehicle's top speed`),
            );
        },
    };
}
