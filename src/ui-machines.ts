import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { Dock } from "./dock";
import { element } from "./ui-fields";
import { machineStatus, swatch } from "./ui-structures";
import { workersList } from "./ui-workers";
import { type Vehicle, Vehicles } from "./vehicles";

/** The dock's Machines panel: every machine and what it is doing, and who there is to drive them. */
export function machinesPanel(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const vehicles = world.resource(Vehicles);
    const list = element("div", { className: "list-rows machine-list" });
    const empty = element("div", { className: "hint" }, "No machines yet. Build a parking space or a barn, then buy some in the shop.");
    const people = workersList(world);
    const node = element("div", { className: "sheet list-panel machines-panel", hidden: true }, element("div", { className: "plan-title" }, "Machines"), empty, list, people.node);
    let shown = "";
    let rows: { vehicle: Vehicle; task: HTMLElement; row: HTMLElement }[] = [];
    return {
        node,
        update() {
            node.hidden = dock.panel !== "machines";
            if (node.hidden) return;
            people.update();
            const key = vehicles.list.map((v) => v.id).join();
            if (key !== shown || rows.length !== vehicles.list.length) {
                shown = key;
                rows = vehicles.list.map((vehicle) => {
                    const task = element("span", { className: "machine-task" });
                    const row = element("button", { className: "field-row machine-row", title: "Show its stats" }, swatch(vehicle), element("span", { className: "field-name" }, vehicle.model), task);
                    row.addEventListener("click", () => select(world, vehicle.id === vehicles.selected ? null : { kind: "vehicle", id: vehicle.id }));
                    return { vehicle, task, row };
                });
                list.replaceChildren(...rows.map((r) => r.row));
                empty.hidden = rows.length > 0;
            }
            // Written in place, so a row stays put under the mouse while its machine works.
            for (const { vehicle, task, row } of rows) {
                const text = machineStatus(vehicle);
                if (task.textContent !== text) task.textContent = text;
                row.classList.toggle("selected", vehicle.id === vehicles.selected);
            }
        },
    };
}
