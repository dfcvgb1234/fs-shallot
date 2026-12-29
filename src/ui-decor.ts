import type { World } from "@dylanebert/shallot";
import { SURFACE_LABELS } from "./areas";
import { BARRIER_TYPES } from "./barriers";
import { look, type PanelData, send } from "./protocol";
import { removalAsked } from "./removal";
import { pick, picked, pickedGate } from "./selection";
import { SURFACES } from "./terrain";
import { barnRows, manureRows } from "./ui-animals";
import { deleteButton, element, outdated, row } from "./ui-fields";
import { marketRows } from "./ui-market";
import { flatStorageRows } from "./ui-flat-storage";
import { productionRows } from "./ui-production";
import { supplyRows } from "./ui-supplies";
import { waterRows } from "./ui-water";
import { housingRows } from "./ui-workers";
import { formatArea, landUnit } from "./units";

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
    close.addEventListener("click", () => pick(world, null));
    return element("div", { className: "card-head" }, title, ...(remove ? [deleteButton(world, subject, "Delete", remove)] : []), close);
}

function areaRows(world: World, { id, name, surface: now, planned, size, perimeter }: PanelData<"area">): HTMLElement[] {
    const surfaces = SURFACES.map((surface) => {
        const button = element("button", { className: `button${surface === planned ? " active" : ""}` }, SURFACE_LABELS[surface]);
        button.addEventListener("click", () => send(world, { type: "resurface", area: id, surface }));
        return button;
    });
    return [
        head(world, `area ${id}`, name, () => send(world, { type: "removeArea", area: id }), (name) => send(world, { type: "renameArea", area: id, name })),
        element("div", { className: "surface-row" }, ...surfaces),
        ...(planned === now ? [] : [element("div", { className: "field-hint muted" }, `Now ${SURFACE_LABELS[now].toLowerCase()}; ${SURFACE_LABELS[planned].toLowerCase()} is planned.`)]),
        row("Size", formatArea(world, size)),
        row("Perimeter", `${Math.round(perimeter)} m`),
    ];
}

function barrierRows(world: World, { id, type, length, gates }: PanelData<"barrier">, gate: number): HTMLElement[] {
    const { label } = BARRIER_TYPES[type];
    if (gate) return [head(world, `barrier ${gate}`, "Gate", () => send(world, { type: "removeGate", gate })), row("In", label)];
    return [
        head(world, `barrier ${id}`, label, () => send(world, { type: "removeBarrier", barrier: id })),
        row("Length", `${Math.round(length)} m`),
        row("Gates", String(gates)),
    ];
}

type Building = PanelData<"building">;

function buildingHead(world: World, { id, name, own, problem }: Building): HTMLElement {
    const top = head(world, `structure ${id}`, name, own ? () => send(world, { type: "demolish", building: id }) : null, own ? (name) => send(world, { type: "renameBuilding", building: id, name }) : undefined);
    const remove = top.querySelector<HTMLButtonElement>(".delete");
    if (remove && problem) Object.assign(remove, { disabled: true, title: problem });
    return top;
}

const buildingRows = ({ label, unfinished, width, depth, level, bales }: Building): HTMLElement[] => [
    row("Type", label),
    ...(unfinished ? [row("Status", "Under construction")] : []),
    row("Footprint", `${width} × ${depth} m`),
    ...(level === null ? [] : [row("In store", element("span", { className: "silo-level" }, level), bales ? "Each of its three bays holds bales of one size, until it is empty" : "A silo holds one grain at a time, until it is empty")]),
];

/** What the card of each kind of building shows below its name, once it is finished. */
const USES = { "flat-storage": flatStorageRows, market: marketRows, supplies: supplyRows, production: productionRows, barn: barnRows, manure: manureRows, housing: housingRows, water: waterRows };

/** The card for a selected ground area, hedge, fence, gate or farm building. */
export function decorCard(world: World): { node: HTMLElement; update(): void } {
    const node = element("div", { className: "field-card decor-card" });
    node.hidden = true;
    let shown = "";
    let live: (() => void) | null = null;
    // Said when Delete has been pressed once: what is in a store goes with it.
    const loss = element("div", { className: "field-hint problem removal-loss" });
    const warn = (building: Building | null) => {
        const lost = building?.contents && removalAsked(world, `structure ${building.id}`) ? building.contents : null;
        if (!lost || node.hidden) return loss.remove();
        const text = `What is in it is lost too: ${lost}`;
        if (loss.textContent !== text) loss.textContent = text;
        if (loss.parentNode !== node) node.firstElementChild?.after(loss);
    };
    const show = (building: Building | null) => {
        const ids = { area: picked(world, "area"), barrier: picked(world, "barrier") };
        const gate = pickedGate(world);
        const area = ids.area ? look(world, "area", { id: ids.area }) : null;
        const barrier = ids.barrier ? look(world, "barrier", { id: ids.barrier }) : null;
        const known = area === undefined || barrier === undefined ? undefined : true;
        if (outdated(node, ids.area ? `area ${ids.area}` : ids.barrier ? `barrier ${ids.barrier}` : `structure ${picked(world, "structure")}`, known)) shown = "";
        if (area === undefined || barrier === undefined) return;
        // Written in place, so the card's buttons stay put while grain or bales come in.
        const level = building?.level ? node.querySelector(".silo-level") : null;
        if (level && level.textContent !== building!.level) level.textContent = building!.level;
        const { level: _, contents, ...lasting } = building ?? {};
        const key = JSON.stringify([area, barrier, gate, lasting, landUnit(world)]);
        if (key === shown) return live?.();
        shown = key;
        node.hidden = !area && !barrier && !building;
        live = null;
        if (area) node.replaceChildren(...areaRows(world, area));
        else if (barrier) node.replaceChildren(...barrierRows(world, barrier, gate));
        else if (building?.use && building.use !== "parking" && !building.unfinished) {
            const part = USES[building.use](world, building.id);
            // When that isn't known yet it is tried again.
            if (!part) shown = "";
            live = part?.update ?? null;
            node.replaceChildren(buildingHead(world, building), ...(part?.rows ?? []));
        } else if (building) node.replaceChildren(buildingHead(world, building), ...buildingRows(building));
    };
    return {
        node,
        update() {
            const id = picked(world, "structure");
            const building = id ? look(world, "building", { id }) : null;
            if (building === undefined) {
                if (outdated(node, `structure ${id}`, building)) shown = "";
                return;
            }
            // What machines are kept in has a card of its own.
            const own = building?.use === "parking" ? null : building;
            show(own);
            warn(own);
        },
    };
}
