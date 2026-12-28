import type { World } from "@dylanebert/shallot";
import { durationText } from "./economy/clock";
import { formatMoney } from "./economy/money";
import { SEASONAL_TERM } from "./economy/prices";
import { look, type PanelData, send } from "./protocol";
import { deleteButton, element } from "./ui-fields";
import { SEASONAL_STEPS } from "./workers/seasonal";
import { pick } from "./selection";

const STEP_NAMES = { cultivating: "Cultivating", sowing: "Sowing", treating: "Crop care", harvesting: "Harvesting" };
const STEP_HELP = {
    cultivating: "While a field's soil waits to be worked or is being worked",
    sowing: "While a field waits to be sown or is being sown",
    treating: "While a field waits to be fertilized or sprayed, or is",
    harvesting: "While a field of yours is ripe or being harvested, its grass mown, or straw or hay baled and brought in",
};

/** What a worker is doing, and how long a seasonal one stays. */
function workerStatus({ task, unpaid, left, leaving }: PanelData<"housing">["residents"][number] | PanelData<"drivers">["workers"][number]): string {
    const parts = [task ?? (unpaid !== null ? `Not paid: ${formatMoney(unpaid)} owed` : "Free")];
    if (leaving) parts.push("leaving");
    else if (left !== null && left > 0) parts.push(`${durationText(left)} left`);
    return parts.join(" · ");
}

/** The part of a house's card about who lives there. `update` keeps what they do and who can be hired current. Null while nothing is known of it. */
export function housingRows(world: World, id: number): { rows: HTMLElement[]; update(): void } | null {
    const house = look(world, "housing", { id });
    if (!house) return null;
    const statuses = house.residents.map((worker) => ({ worker, node: element("span", { className: "worker-status" }) }));
    const people = statuses.map(({ worker, node }) => {
        const wage = `${worker.kind === "permanent" ? "Permanent" : "Seasonal"} · ${formatMoney(worker.wage)} a month`;
        const line = element("div", { className: "worker-row" }, element("span", { className: "worker-name" }, worker.name), element("span", { className: "worker-wage" }, wage), node);
        if (worker.kind === "permanent" && !worker.leaving) {
            const button = deleteButton(world, `worker ${worker.id}`, "", () => send(world, { type: "dismiss", worker: worker.id }), "Dismiss");
            button.title = "Leaves once the machine is parked, with a month's wage as notice";
            line.append(button);
        }
        return line;
    });
    const hiring = house.hiring.map(({ kind, ...terms }) => {
        const wage = `${formatMoney(terms.wage)} a month`;
        const button = element("button", { className: "button hire-worker" }, kind === "permanent" ? `Hire permanently · ${wage}` : `Hire for ${SEASONAL_TERM} months · ${wage}`);
        button.addEventListener("click", () => send(world, { type: "hire", house: id, kind }));
        return { kind, button };
    });
    const { wanted } = house;
    const automatic = wanted
        ? [
              element("div", { className: "card-section" }, "Hire by itself for"),
              ...SEASONAL_STEPS.map((step) => {
                  const change = (text: string, by: number, title: string) => {
                      const button = element("button", { className: "button", title, disabled: wanted[step] + by < 0 || wanted[step] + by > house.beds }, text);
                      button.addEventListener("click", () => send(world, { type: "setWanted", house: id, step, count: wanted[step] + by }));
                      return button;
                  };
                  const name = STEP_NAMES[step];
                  return element(
                      "div",
                      { className: "wanted-row", title: STEP_HELP[step] },
                      element("span", { className: "wanted-name" }, name),
                      change("−", -1, `One worker fewer for ${name.toLowerCase()}`),
                      element("span", { className: "wanted-count" }, String(wanted[step])),
                      change("+", 1, `One worker more for ${name.toLowerCase()}`),
                  );
              }),
              element("div", { className: "field-hint muted" }, `Seasonal workers come when there is such work, for ${SEASONAL_TERM} months at a time, and stay on while it lasts.`),
          ]
        : [];
    const update = () => {
        const now = look(world, "housing", { id });
        if (!now) return;
        for (const { worker, node } of statuses) {
            const person = now.residents.find((w) => w.id === worker.id);
            if (!person) continue;
            const text = workerStatus(person);
            if (node.textContent !== text) node.textContent = text;
            node.classList.toggle("unpaid", person.unpaid !== null);
        }
        for (const { kind, button } of hiring) {
            const { problem } = now.hiring.find((h) => h.kind === kind)!;
            button.disabled = problem !== null;
            button.title = problem ?? "Wages are paid on the 1st";
        }
    };
    update();
    return { rows: [element("div", { className: "card-section" }, `Workers · ${house.residents.length} of ${house.beds} beds`), ...people, ...hiring.map((h) => h.button), ...automatic], update };
}

/** The part of the Machines panel about who can drive them: how many are free, what they cost, and everybody by name. */
export function workersList(world: World): { node: HTMLElement; update(): void } {
    const title = element("div", { className: "card-section workers-title" });
    const list = element("div", { className: "list-rows worker-list" });
    const node = element("div", { className: "workers" }, title, list);
    let shown = "";
    let rows: HTMLElement[] = [];
    let own = element("span", {});
    return {
        node,
        update() {
            const drivers = look(world, "drivers");
            node.hidden = !drivers;
            if (!drivers) return;
            const key = JSON.stringify(drivers.workers.map(({ id, name, house }) => [id, name, house]));
            if (key !== shown) {
                shown = key;
                own = element("span", { className: "machine-task" });
                const you = element("div", { className: "worker-line" }, element("span", {}, "You"), own);
                rows = drivers.workers.map(() => element("span", { className: "machine-task" }));
                const lines = drivers.workers.map(({ name, house }, i) => {
                    const line = element("button", { className: "field-row worker-line", title: `Lives in ${house.name}` }, element("span", {}, name), rows[i]!);
                    line.addEventListener("click", () => pick(world, { kind: "structure", id: house.id }));
                    return line;
                });
                list.replaceChildren(you, ...lines);
            }
            const { free, count, wages: bill } = drivers;
            const heading = `Drivers · ${free} of ${count} free${bill > 0 ? ` · ${formatMoney(bill)} a month` : ""}`;
            if (title.textContent !== heading) title.textContent = heading;
            const doing = drivers.you ?? "Free";
            if (own.textContent !== doing) own.textContent = doing;
            for (const [i, worker] of drivers.workers.entries()) {
                const status = rows[i]!;
                const text = workerStatus(worker);
                if (status.textContent !== text) status.textContent = text;
                status.classList.toggle("unpaid", worker.unpaid !== null);
            }
        },
    };
}
