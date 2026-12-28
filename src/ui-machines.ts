import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { Dock } from "./dock";
import { look } from "./protocol";
import { Selection } from "./selection";
import { element } from "./ui-fields";
import { swatch } from "./ui-vehicle";
import { workersList } from "./ui-workers";

/** The dock's Machines panel: every machine and what it is doing, and who there is to drive them. */
export function machinesPanel(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const selection = world.resource(Selection);
    const list = element("div", { className: "list-rows machine-list" });
    const empty = element("div", { className: "hint" }, "No machines yet. Build a parking space or a barn, then buy some in the shop.");
    const people = workersList(world);
    const node = element("div", { className: "sheet list-panel machines-panel", hidden: true }, element("div", { className: "plan-title" }, "Machines"), empty, list, people.node);
    let shown = "";
    let rows: { id: number; task: HTMLElement; row: HTMLElement }[] = [];
    return {
        node,
        update() {
            node.hidden = dock.panel !== "machines";
            if (node.hidden) return;
            people.update();
            const machines = look(world, "machines") ?? [];
            const key = machines.map((v) => v.id).join();
            if (key !== shown) {
                shown = key;
                rows = machines.map((vehicle) => {
                    const task = element("span", { className: "machine-task" });
                    const row = element("button", { className: "field-row machine-row", title: "Show its stats" }, swatch(vehicle), element("span", { className: "field-name" }, vehicle.model), task);
                    row.addEventListener("click", () => select(world, vehicle.id === selection.vehicle ? null : { kind: "vehicle", id: vehicle.id }));
                    return { id: vehicle.id, task, row };
                });
                list.replaceChildren(...rows.map((r) => r.row));
                empty.hidden = rows.length > 0;
            }
            // Written in place, so a row stays put under the mouse while its machine works.
            for (const [i, { id, task, row }] of rows.entries()) {
                const text = machines[i]!.status;
                if (task.textContent !== text) task.textContent = text;
                row.classList.toggle("selected", id === selection.vehicle);
            }
        },
    };
}
