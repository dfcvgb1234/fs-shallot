import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { CROP_TYPES, GRAINS } from "./fields/crop-types";
import { amountText, type Good, goodName, GOODS } from "./goods";
import { look, send } from "./protocol";
import { element, row } from "./ui-fields";

const write = (node: HTMLElement, text: string) => {
    if (node.textContent !== text) node.textContent = text;
};
const css = ([r, g, b]: readonly number[]) => `rgb(${Math.round(r! * 255)}, ${Math.round(g! * 255)}, ${Math.round(b! * 255)})`;
const section = (title: string) => element("div", { className: "card-section" }, title);

/** What a recipe is told for: 1,000 L of what is poured, 100 kg, or 10 animals. */
const TOLD: Record<string, number> = { L: 1000, kg: 100, head: 10 };

/** "1,000 L wheat", but "10 pigs" */
const measured = (good: Good, amount: number) => (GOODS[good].unit === "head" ? `${amount} ${goodName(good)}` : `${amountText(good, amount)} ${goodName(good)}`);

/** Rows of a production's card: what it makes and has, what that earns, what is brought to it, and its switch. `update` keeps the live figures current. Null while nothing is known of it. */
export function productionRows(world: World, id: number): { rows: HTMLElement[]; update(): void } | null {
    const first = look(world, "production", { id });
    if (!first) return null;
    let now = first;
    const inputs = first.supply.map(({ good }) => good);
    const live: (() => void)[] = [];
    const status = element("div", { className: "harvest-status production-status" });
    const problem = element("div", { className: "field-hint harvest-hint production-problem" });
    live.push(() => {
        write(status, now.status);
        status.classList.toggle("unpaid", now.stuck);
        write(problem, now.problem ?? "");
        problem.hidden = !problem.textContent;
    });

    const makes = first.makes.map(({ good, out, yields }) => {
        const told = TOLD[GOODS[good].unit]!;
        return row(measured(good, told), measured(out, told * yields));
    });

    // All it can have, so that one which comes in while the card is open only has to be shown.
    const stock = first.stock.map(({ good, room }, i) => {
        const level = element("span", {});
        level.style.background = css(GOODS[good].color);
        const amount = element("span", { className: "stock-amount" });
        const node = element("div", { className: "stock-row" }, element("span", {}, GOODS[good].name), element("div", { className: "bar" }, level), amount);
        live.push(() => {
            const { there, shown } = now.stock[i]!;
            node.hidden = !shown;
            const width = `${((there / room) * 100).toFixed(1)}%`;
            if (level.style.width !== width) level.style.width = width;
            write(amount, `${Math.round(there).toLocaleString("en")} of ${amountText(good, room)}`);
        });
        return node;
    });

    const gain = element("span", { className: "production-gain" });
    live.push(() => write(gain, formatMoney(now.gain)));

    const supply = first.supply.map(({ good, kept }, i) => {
        const box = element("input", { type: "checkbox", checked: kept });
        box.addEventListener("change", () => send(world, { type: "keepSupplied", building: id, good, on: box.checked }));
        const button = element("button", { className: "button bring" });
        button.addEventListener("click", () => send(world, { type: "bring", building: id, good, on: !now.supply[i]!.asked }));
        const coming = element("span", { className: "field-hint muted bring-coming" });
        live.push(() => {
            const { asked, problem: why, coming: amount, waiting } = now.supply[i]!;
            write(button, asked ? "Stop" : "Bring");
            button.disabled = why !== null;
            button.title = why ?? (asked ? "Bring no more. What is on the road still comes" : `Fetch ${goodName(good)} until it is full`);
            write(coming, amount >= 1 ? `${amountText(good, amount)} on the way` : asked ? (waiting ?? "Waiting for a vehicle") : "");
            coming.hidden = !coming.textContent;
        });
        const label = element("label", { className: "filter-row", title: "Have it brought from your stores whenever there is room. What a market is to buy a set amount of is left there" }, box, `Keep ${goodName(good)} supplied`);
        return element("div", { className: "bring-row" }, label, button, coming);
    });

    const takes =
        first.takes
            ? [
                  section("Makes seed of"),
                  element(
                      "div",
                      { className: "takes-row" },
                      ...GRAINS.map((grain) => {
                          const button = element("button", { className: `button${grain === first.takes ? " active" : ""}`, title: "What it still has of another grain is worked up as well" }, CROP_TYPES[grain].grain);
                          button.addEventListener("click", () => send(world, { type: "setSeedGrain", building: id, grain }));
                          return button;
                      }),
                  ),
              ]
            : [];

    const power = element("button", { className: "button production-switch", title: first.on ? "It stands still, costs nothing, and nothing more is brought by itself" : "" }, first.on ? "Switch off" : "Switch on");
    power.addEventListener("click", () => send(world, { type: "switchProduction", building: id, on: !first.on }));

    const update = () => {
        now = look(world, "production", { id }) ?? now;
        live.forEach((show) => show());
    };
    live.forEach((show) => show());
    return {
        rows: [
            status,
            problem,
            ...takes,
            section("Recipe"),
            ...makes,
            section("In store"),
            ...stock,
            section("A month of work"),
            row("Works up", inputs.length > 1 ? `${amountText(inputs[0]!, first.rate)} grain` : measured(inputs[0]!, first.rate)),
            row("Running cost", formatMoney(first.cost), "Paid for the time it works: it costs nothing while it stands still"),
            row(first.takes ? "Saves" : "Earns", gain, first.takes ? "Next to buying the seed, less what the grain is worth and the running cost" : "What it adds to the worth of what it works up at usual prices, less the running cost"),
            section("Supply"),
            ...supply,
            power,
        ],
        update,
    };
}
