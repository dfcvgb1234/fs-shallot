import type { World } from "@dylanebert/shallot";
import { type Area, Areas, deleteArea, renameArea, setSurface, SURFACE_LABELS } from "./areas";
import { type Barrier, BARRIER_TYPES, barrierLength, Barriers, deleteBarrier, deleteGate } from "./barriers";
import { select } from "./build";
import { perimeter, polygonArea } from "./fields/geometry";
import { deleteStructure, renameStructure, Silo, type Structure, Structures, VehicleBarn } from "./structures";
import { SURFACES } from "./terrain";
import { element, formatArea, row } from "./ui-fields";

/** A card's top line: a name (editable with `rename`), Delete and close. */
function head(world: World, name: string, remove: () => void, rename?: (name: string) => void): HTMLElement {
    let title: HTMLElement = element("span", { className: "card-title" }, name);
    if (rename) {
        const input = element("input", { className: "control-input field-title", value: name, maxLength: 40 });
        input.addEventListener("change", () => rename(input.value));
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") input.blur();
        });
        title = input;
    }
    const drop = element("button", { className: "button danger", title: "Delete (Del)" }, "Delete");
    drop.addEventListener("click", remove);
    const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
    close.addEventListener("click", () => select(world, null));
    return element("div", { className: "card-head" }, title, drop, close);
}

function areaRows(world: World, area: Area): HTMLElement[] {
    const surfaces = SURFACES.map((surface) => {
        const button = element("button", { className: `button${surface === area.surface ? " active" : ""}` }, SURFACE_LABELS[surface]);
        button.addEventListener("click", () => setSurface(world, area.id, surface));
        return button;
    });
    return [
        head(world, area.name, () => deleteArea(world, area.id), (name) => renameArea(world, area.id, name)),
        element("div", { className: "surface-row" }, ...surfaces),
        row("Size", formatArea(polygonArea(area.points))),
        row("Perimeter", `${Math.round(perimeter(area.points))} m`),
    ];
}

function barrierRows(world: World, barrier: Barrier, gate: number): HTMLElement[] {
    const { label } = BARRIER_TYPES[barrier.type];
    if (gate)
        return [head(world, "Gate", () => deleteGate(world, gate)), row("In", label)];
    return [
        head(world, label, () => deleteBarrier(world, barrier.id)),
        row("Length", `${Math.round(barrierLength(barrier.points))} m`),
        row("Gates", String(barrier.gates.length)),
    ];
}

const siloLevel = (silo: Silo) =>
    `${Math.round(silo.grain + silo.heap).toLocaleString("en")} of ${silo.capacity.toLocaleString("en")} L`;

function structureRows(world: World, structure: Structure): HTMLElement[] {
    return [
        head(world, structure.name, () => deleteStructure(world, structure.id), (name) => renameStructure(world, structure.id, name)),
        row("Type", structure.label),
        row("Footprint", `${structure.width} × ${structure.depth} m`),
        ...(structure instanceof Silo ? [row("Wheat in store", element("span", { className: "silo-level" }, siloLevel(structure)))] : []),
    ];
}

/** The card for a selected ground area, hedge, fence, gate or farm building. */
export function decorCard(world: World): { node: HTMLElement; update(): void } {
    const areas = world.resource(Areas);
    const barriers = world.resource(Barriers);
    const structures = world.resource(Structures);
    const node = element("div", { className: "field-card decor-card" });
    node.hidden = true;
    let shown = "";
    return {
        node,
        update() {
            const selected = structures.list.find((s) => s.id === structures.selected);
            const level = selected instanceof Silo ? node.querySelector(".silo-level") : null;
            // Written in place, so the card's buttons stay put while grain flows in.
            if (level) level.textContent = siloLevel(selected as Silo);
            const key = `${areas.version}:${barriers.version}:${structures.version}`;
            if (key === shown) return;
            shown = key;
            const area = areas.list.find((a) => a.id === areas.selected);
            const barrier = barriers.list.find((b) => b.id === barriers.selected);
            // The vehicle barn has a card of its own.
            const structure = selected instanceof VehicleBarn ? undefined : selected;
            node.hidden = !area && !barrier && !structure;
            if (area) node.replaceChildren(...areaRows(world, area));
            else if (barrier) node.replaceChildren(...barrierRows(world, barrier, barriers.selectedGate));
            else if (structure) node.replaceChildren(...structureRows(world, structure));
        },
    };
}
