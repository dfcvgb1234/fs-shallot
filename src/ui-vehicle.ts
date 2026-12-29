import type { World } from "@dylanebert/shallot";
import { look } from "./protocol";
import { pick, picked } from "./selection";
import { element, outdated, row } from "./ui-fields";

const hex = ([r, g, b]: readonly number[]) =>
    `rgb(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)})`;

/** A square in a vehicle's color. */
export function swatch({ color }: { color: readonly number[] }): HTMLElement {
    const node = element("span", { className: "swatch" });
    node.style.background = hex(color);
    return node;
}

/** The card for the selected vehicle, picked on the map or in the card of where it is kept: what it is doing, and its stats. */
export function vehicleCard(world: World): { node: HTMLElement; update(): void } {
    const node = element("div", { className: "field-card vehicle-card" });
    node.hidden = true;
    let shown = "";
    /** the value cells, rewritten as the vehicle drives without rebuilding the card */
    let values: HTMLElement[] = [];
    return {
        node,
        update() {
            const id = picked(world, "vehicle");
            const vehicle = id ? look(world, "machine", { id }) : null;
            if (outdated(node, id, vehicle)) shown = "";
            if (vehicle === undefined) return;
            const { sections = [], home = null } = vehicle ?? {};
            const key = JSON.stringify([vehicle?.id, home]);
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
            close.addEventListener("click", () => pick(world, null));
            const rows = sections.flatMap(({ title, rows }) => [
                element("div", { className: "card-section" }, title),
                ...rows.map(([label, text]) => {
                    const value = element("span", {}, text);
                    values.push(value);
                    return row(label, value);
                }),
            ]);
            const kept: HTMLElement[] = [];
            if (home) {
                const open = element("button", { className: "button", title: "Show where it is kept" }, home.name);
                open.addEventListener("click", () => pick(world, { kind: "structure", id: home.id }));
                kept.push(element("div", { className: "card-section" }, "Kept in"), open);
            }
            node.replaceChildren(
                element("div", { className: "card-head" }, swatch(vehicle), element("span", { className: "card-title" }, vehicle.model), close),
                ...rows,
                ...kept,
            );
        },
    };
}
