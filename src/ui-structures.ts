import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { deleteRoad, ROAD_TYPES, Roads } from "./roads";
import {
    buyVehicle,
    deleteProblem,
    deleteStructure,
    renameStructure,
    Structures,
    VehicleBarn,
} from "./structures";
import { element, row } from "./ui-fields";
import { SHOP } from "./vehicles";

const CATEGORY: Record<string, string> = {
    harvester: "Harvester",
    tractor: "Tractor",
    truck: "Truck",
    support: "Support",
};

const hex = ([r, g, b]: readonly number[]) =>
    `rgb(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)})`;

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
                const swatch = element("span", { className: "swatch" });
                if (vehicle) swatch.style.background = hex(vehicle.asset ? [0.9, 0.62, 0.1] : vehicle.color);
                return element(
                    "div",
                    { className: `bay-row${vehicle ? "" : " empty"}` },
                    element("span", { className: "bay-number" }, String(i + 1)),
                    swatch,
                    element("span", { className: "bay-name" }, vehicle ? vehicle.model : "Empty"),
                    element("span", { className: "bay-status" }, vehicle ? (vehicle.task ?? "Parked") : ""),
                );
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
                    element("span", { className: "shop-category" }, CATEGORY[sample.category] ?? sample.category),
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
