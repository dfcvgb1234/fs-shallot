import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { deleteRoad, ROAD_TYPES, Roads } from "./roads";
import {
    buyVehicle,
    deleteProblem,
    deleteStructure,
    homeBarn,
    renameStructure,
    Structures,
    VehicleBarn,
} from "./structures";
import { element, row } from "./ui-fields";
import { SHOP, VEHICLE_CATEGORIES, type Vehicle, vehicleActivity, Vehicles, vehicleStats } from "./vehicles";

const hex = ([r, g, b]: readonly number[]) =>
    `rgb(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)})`;

/** A square in a vehicle's color. */
function swatch(vehicle: Vehicle): HTMLElement {
    const node = element("span", { className: "swatch" });
    node.style.background = hex(vehicle.asset ? [0.9, 0.62, 0.1] : vehicle.color);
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
    let shown = "";
    return {
        node,
        update() {
            const structure = state.list.find((s) => s.id === state.selected);
            const barn = structure instanceof VehicleBarn ? structure : null;
            const tasks = barn ? barn.bays.map((v) => v?.task ?? "").join("|") : "";
            const key = `${state.selected}:${state.version}:${tasks}`;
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
            const remove = element(
                "button",
                {
                    className: "button danger",
                    disabled: problem !== null,
                    title: problem ?? "Delete this barn and the vehicles parked in it",
                },
                "Delete",
            );
            remove.addEventListener("click", () => deleteStructure(world, barn.id));
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => select(world, null));

            const used = barn.bays.filter(Boolean).length;
            const bays = barn.bays.map((vehicle, i) => {
                const cells = [
                    element("span", { className: "bay-number" }, String(i + 1)),
                    vehicle ? swatch(vehicle) : element("span", { className: "swatch" }),
                    element("span", { className: "bay-name" }, vehicle ? vehicle.model : "Empty"),
                    element("span", { className: "bay-status" }, vehicle ? vehicleActivity(vehicle) : ""),
                ];
                if (!vehicle) return element("div", { className: "bay-row empty" }, ...cells);
                const button = element("button", { className: "bay-row", title: "Show this vehicle's stats" }, ...cells);
                button.addEventListener("click", () => select(world, { kind: "vehicle", id: vehicle.id }));
                return button;
            });

            const full = barn.freeBay() < 0;
            const shop = SHOP.map((Model) => {
                const sample = new Model();
                const button = element(
                    "button",
                    {
                        className: "button shop-item",
                        disabled: full,
                        title: full ? "Every bay is taken" : `Buy a ${sample.model.toLowerCase()} (free for now)`,
                    },
                    element("span", { className: "shop-model" }, sample.model),
                    element("span", { className: "shop-category" }, VEHICLE_CATEGORIES[sample.category]),
                );
                button.addEventListener("click", () => buyVehicle(world, barn, Model));
                return button;
            });

            node.replaceChildren(
                element("div", { className: "card-head" }, name, remove, close),
                element("div", { className: "card-section" }, `Bays · ${used} of ${barn.bayCount} used`),
                ...bays,
                element("div", { className: "card-section" }, "Buy a vehicle"),
                element("div", { className: "shop" }, ...shop),
                element("div", { className: "field-hint muted" }, "Vehicles are free for now. Each parks in the next empty bay."),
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
            const remove = element("button", { className: "button danger", title: "Delete this road (Del)" }, "Delete");
            remove.addEventListener("click", () => deleteRoad(world, road.id));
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
