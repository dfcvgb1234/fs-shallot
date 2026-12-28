import type { World } from "@dylanebert/shallot";
import { AnimalBarn, ManureStore } from "./animals";
import { type Area, Areas, deleteArea, renameArea, SURFACE_LABELS } from "./areas";
import { BALE_GOODS, BALE_KINDS, balesText } from "./bales";
import { type Barrier, BARRIER_TYPES, barrierLength, Barriers, deleteBarrier, deleteGate } from "./barriers";
import { select } from "./build";
import { GOODS } from "./goods";
import { perimeter, polygonArea } from "./fields/geometry";
import { contentsText, deleteProblem, deleteStructure, HayShelter, Housing, isStore, Market, Parking, renameStructure, Silo, type Structure, Structures, SupplyStore } from "./structures";
import { SURFACES } from "./terrain";
import { Planning, planSurface, plannedSurface } from "./planning";
import { deleteButton, element, formatArea, row, tonnes } from "./ui-fields";
import { Production } from "./production";
import { removalAsked } from "./removal";
import { barnRows, manureRows } from "./ui-animals";
import { marketRows } from "./ui-market";
import { isWaterBuilding, waterRows } from "./ui-water";
import { productionRows } from "./ui-production";
import { supplyRows } from "./ui-supplies";
import { housingRows } from "./ui-workers";
import { Workers } from "./workers";

/** A card's top line: a name (editable with `rename`), Delete for what can be removed, and close. */
function head(world: World, subject: string, name: string, remove: (() => void) | null, rename?: (name: string) => void): HTMLElement {
    let title: HTMLElement = element("span", { className: "card-title" }, name);
    if (rename) {
        const input = element("input", { className: "control-input field-title", value: name, maxLength: 40 });
        input.addEventListener("change", () => rename(input.value));
        input.addEventListener("keydown", (event) => {
            if (event.key === "Enter") input.blur();
        });
        title = input;
    }
    const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
    close.addEventListener("click", () => select(world, null));
    return element("div", { className: "card-head" }, title, ...(remove ? [deleteButton(world, subject, "Delete", remove)] : []), close);
}

function areaRows(world: World, area: Area): HTMLElement[] {
    const chosen = plannedSurface(world, area.id, area.surface);
    const surfaces = SURFACES.map((surface) => {
        const button = element("button", { className: `button${surface === chosen ? " active" : ""}` }, SURFACE_LABELS[surface]);
        button.addEventListener("click", () => planSurface(world, area.id, surface));
        return button;
    });
    return [
        head(world, `area ${area.id}`, area.name, () => deleteArea(world, area.id), (name) => renameArea(world, area.id, name)),
        element("div", { className: "surface-row" }, ...surfaces),
        ...(chosen === area.surface ? [] : [element("div", { className: "field-hint muted" }, `Now ${SURFACE_LABELS[area.surface].toLowerCase()}; ${SURFACE_LABELS[chosen].toLowerCase()} is planned.`)]),
        row("Size", formatArea(polygonArea(area.points))),
        row("Perimeter", `${Math.round(perimeter(area.points))} m`),
    ];
}

function barrierRows(world: World, barrier: Barrier, gate: number): HTMLElement[] {
    const { label } = BARRIER_TYPES[barrier.type];
    if (gate)
        return [head(world, `barrier ${gate}`, "Gate", () => deleteGate(world, gate)), row("In", label)];
    return [
        head(world, `barrier ${barrier.id}`, label, () => deleteBarrier(world, barrier.id)),
        row("Length", `${Math.round(barrierLength(barrier.points))} m`),
        row("Gates", String(barrier.gates.length)),
    ];
}

function siloLevel(silo: Silo): string {
    const amount = `${Math.round(silo.grain + silo.heap).toLocaleString("en")} of ${silo.capacity.toLocaleString("en")} L`;
    return silo.holds ? `${GOODS[silo.holds].name} · ${amount}` : amount;
}

/** What is in a hay shelter: how many bales of each size and good, and how full it is. */
function shelterLevel(shelter: HayShelter): string {
    const goods = BALE_GOODS.flatMap((good) => {
        const bales = BALE_KINDS.filter((kind) => shelter.holds(kind, good) > 0).map((kind) => balesText(shelter.holds(kind, good), { kind, good }));
        return bales.length ? [`${bales.join(", ")} · ${tonnes(shelter.stockOf(good))}`] : [];
    });
    return goods.join(" · ") || "Empty";
}

const levelOf = (structure: Structure | undefined) => (structure instanceof Silo ? siloLevel(structure) : structure instanceof HayShelter ? shelterLevel(structure) : null);

function structureRows(world: World, structure: Structure): HTMLElement[] {
    const own = !structure.public;
    const top = head(world, `structure ${structure.id}`, structure.name, own ? () => deleteStructure(world, structure.id) : null, own ? (name) => renameStructure(world, structure.id, name) : undefined);
    const problem = deleteProblem(world, structure.id);
    const remove = top.querySelector<HTMLButtonElement>(".delete");
    if (remove && problem) Object.assign(remove, { disabled: true, title: problem });
    return [
        top,
        row("Type", structure.label),
        ...(structure.construction === null ? [] : [row("Status", "Under construction")]),
        row("Footprint", `${structure.width} × ${structure.depth} m`),
        ...(structure instanceof Silo ? [row("In store", element("span", { className: "silo-level" }, siloLevel(structure)), "A silo holds one grain at a time, until it is empty")] : []),
        ...(structure instanceof HayShelter ? [row("In store", element("span", { className: "silo-level" }, shelterLevel(structure)), "Each of its three bays holds bales of one size, until it is empty")] : []),
    ];
}

/** The card for a selected ground area, hedge, fence, gate or farm building. */
export function decorCard(world: World): { node: HTMLElement; update(): void } {
    const areas = world.resource(Areas);
    const barriers = world.resource(Barriers);
    const structures = world.resource(Structures);
    const node = element("div", { className: "field-card decor-card" });
    node.hidden = true;
    const planning = world.resource(Planning);
    const staff = world.resource(Workers);
    let shown = "";
    let live: (() => void) | null = null;
    // Said when Delete has been pressed once: what is in a store goes with it.
    const loss = element("div", { className: "field-hint problem removal-loss" });
    const warn = () => {
        const selected = structures.list.find((s) => s.id === structures.selected);
        const lost = selected && isStore(selected) && removalAsked(world, `structure ${selected.id}`) ? contentsText(selected) : null;
        if (!lost || node.hidden) return loss.remove();
        const text = `What is in it is lost too: ${lost}`;
        if (loss.textContent !== text) loss.textContent = text;
        if (loss.parentNode !== node) node.firstElementChild?.after(loss);
    };
    /** Show what a building's own panel has to say below its name. When that isn't known yet it is tried again. */
    const put = (structure: Structure, part: { rows: HTMLElement[]; update(): void } | null) => {
        if (!part) shown = "";
        live = part?.update ?? null;
        node.replaceChildren(structureRows(world, structure)[0]!, ...(part?.rows ?? []));
    };
    const show = () => {
        const selected = structures.list.find((s) => s.id === structures.selected);
        const text = levelOf(selected);
        const level = text === null ? null : node.querySelector(".silo-level");
        // Written in place, so the card's buttons stay put while grain or bales come in.
        if (level && level.textContent !== text) level.textContent = text;
        const key = `${areas.version}:${barriers.version}:${structures.version}:${planning.version}:${staff.version}`;
        if (key === shown) return live?.();
        shown = key;
        const area = areas.list.find((a) => a.id === areas.selected);
        const barrier = barriers.list.find((b) => b.id === barriers.selected);
        // What machines are kept in has a card of its own.
        const structure = selected instanceof Parking ? undefined : selected;
        node.hidden = !area && !barrier && !structure;
        live = null;
        if (area) node.replaceChildren(...areaRows(world, area));
        else if (barrier) node.replaceChildren(...barrierRows(world, barrier, barriers.selectedGate));
        else if (structure instanceof Market && structure.construction === null) {
            put(structure, marketRows(world, structure.id));
        } else if (structure instanceof SupplyStore && structure.construction === null) {
            put(structure, supplyRows(world, structure.id));
        } else if (structure instanceof Production && structure.construction === null) {
            const { rows, update } = productionRows(world, structure);
            live = update;
            node.replaceChildren(structureRows(world, structure)[0]!, ...rows);
        } else if (structure instanceof AnimalBarn && structure.construction === null) {
            const { rows, update } = barnRows(world, structure);
            live = update;
            node.replaceChildren(structureRows(world, structure)[0]!, ...rows);
        } else if (structure instanceof ManureStore && structure.construction === null) {
            const { rows, update } = manureRows(world, structure);
            live = update;
            node.replaceChildren(structureRows(world, structure)[0]!, ...rows);
        } else if (structure instanceof Housing && structure.construction === null) {
            put(structure, housingRows(world, structure.id));
        } else if (isWaterBuilding(structure) && structure.construction === null) {
            const { rows, update } = waterRows(world, structure);
            live = update;
            node.replaceChildren(structureRows(world, structure)[0]!, ...rows);
        } else if (structure) node.replaceChildren(...structureRows(world, structure));
    };
    return {
        node,
        update() {
            show();
            warn();
        },
    };
}
