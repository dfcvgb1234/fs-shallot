import type { World } from "@dylanebert/shallot";
import { select } from "./build";
import { Clock, durationText, MONTH } from "./economy/clock";
import { formatMoney } from "./economy/money";
import { SEASONAL_TERM } from "./economy/prices";
import { Intake } from "./planning/intake";
import { type FarmWorker, type Housing, Structures, type WorkerKind } from "./structures";
import { deleteButton, element } from "./ui-fields";
import { dismiss, freeDrivers, hire, hireProblem, houses, wageBill, wageOf, Workers, workers } from "./workers";
import { SEASONAL_STEPS, setWanted } from "./workers/seasonal";

const STEP_NAMES = { cultivating: "Cultivating", sowing: "Sowing", treating: "Crop care", harvesting: "Harvesting" };
const STEP_HELP = {
    cultivating: "While a field's soil waits to be worked or is being worked",
    sowing: "While a field waits to be sown or is being sown",
    treating: "While a field waits to be fertilized or sprayed, or is",
    harvesting: "While a field of yours is ripe or being harvested, its grass mown, or straw or hay baled and brought in",
};

/** What a worker is doing, and how long a seasonal one stays. */
function workerStatus(world: World, worker: FarmWorker): string {
    const { vehicle, until, leaving, unpaidSince } = worker;
    const left = until === null ? 0 : until - world.resource(Clock).elapsed;
    const parts = [vehicle?.task ?? (unpaidSince !== null ? `Not paid: ${formatMoney(worker.owed)} owed` : "Free")];
    if (leaving) parts.push("leaving");
    else if (left > 0) parts.push(`${durationText(left / MONTH)} left`);
    return parts.join(" · ");
}

/** The part of a house's card about who lives there. `update` keeps what they do and who can be hired current. */
export function housingRows(world: World, house: Housing): { rows: HTMLElement[]; update(): void } {
    const statuses = house.residents.map((worker) => ({ worker, node: element("span", { className: "worker-status" }) }));
    const people = statuses.map(({ worker, node }) => {
        const wage = `${worker.kind === "permanent" ? "Permanent" : "Seasonal"} · ${formatMoney(wageOf(world, worker.kind))} a month`;
        const line = element("div", { className: "worker-row" }, element("span", { className: "worker-name" }, worker.name), element("span", { className: "worker-wage" }, wage), node);
        if (worker.kind === "permanent" && !worker.leaving) {
            const button = deleteButton(world, `worker ${worker.id}`, "", () => dismiss(world, worker), "Dismiss");
            button.title = "Leaves once the machine is parked, with a month's wage as notice";
            line.append(button);
        }
        return line;
    });
    const hiring = (["permanent", "seasonal"] as WorkerKind[])
        .filter((kind) => kind === "seasonal" || !house.seasonalOnly)
        .map((kind) => {
            const wage = `${formatMoney(wageOf(world, kind))} a month`;
            const button = element("button", { className: "button hire-worker" }, kind === "permanent" ? `Hire permanently · ${wage}` : `Hire for ${SEASONAL_TERM} months · ${wage}`);
            button.addEventListener("click", () => hire(world, house, kind));
            return { kind, button };
        });
    const { wanted } = house;
    const automatic = wanted
        ? [
              element("div", { className: "card-section" }, "Hire by itself for"),
              ...SEASONAL_STEPS.map((step) => {
                  const change = (text: string, by: number, title: string) => {
                      const button = element("button", { className: "button", title, disabled: wanted[step] + by < 0 || wanted[step] + by > house.beds }, text);
                      button.addEventListener("click", () => setWanted(world, house, step, wanted[step] + by));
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
        for (const { worker, node } of statuses) {
            const text = workerStatus(world, worker);
            if (node.textContent !== text) node.textContent = text;
            node.classList.toggle("unpaid", worker.unpaidSince !== null);
        }
        for (const { kind, button } of hiring) {
            const problem = hireProblem(world, house, kind);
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
    // There a machine drives without anybody.
    node.hidden = world.resource(Intake).sandbox;
    let shown = "";
    let rows: { worker: FarmWorker; status: HTMLElement }[] = [];
    let own = element("span", {});
    return {
        node,
        update() {
            if (node.hidden) return;
            const key = `${world.resource(Workers).version}:${world.resource(Structures).version}`;
            if (key !== shown) {
                shown = key;
                own = element("span", { className: "machine-task" });
                const you = element("div", { className: "worker-line" }, element("span", {}, "You"), own);
                rows = [];
                const lines = houses(world).flatMap((house) =>
                    house.residents.map((worker) => {
                        const status = element("span", { className: "machine-task" });
                        rows.push({ worker, status });
                        const line = element("button", { className: "field-row worker-line", title: `Lives in ${house.name}` }, element("span", {}, worker.name), status);
                        line.addEventListener("click", () => select(world, { kind: "structure", id: house.id }));
                        return line;
                    }),
                );
                list.replaceChildren(you, ...lines);
            }
            const free = Math.max(0, freeDrivers(world));
            const count = 1 + workers(world).length;
            const bill = wageBill(world);
            const heading = `Drivers · ${free} of ${count} free${bill > 0 ? ` · ${formatMoney(bill)} a month` : ""}`;
            if (title.textContent !== heading) title.textContent = heading;
            const doing = world.resource(Workers).farmer?.task ?? "Free";
            if (own.textContent !== doing) own.textContent = doing;
            for (const { worker, status } of rows) {
                const text = workerStatus(world, worker);
                if (status.textContent !== text) status.textContent = text;
                status.classList.toggle("unpaid", worker.unpaidSince !== null);
            }
        },
    };
}
