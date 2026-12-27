import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { CROP_TYPES, GRAINS } from "./fields/crop-types";
import { amountText, type Good, goodName, GOODS } from "./goods";
import { comingTo, requestProblem } from "./haul/goods";
import { bring, bringProblem, monthlyGain, type Production, runningCost, SeedPlant, setSupplied, setSwitched, setTakes, shownInputs, shownOutputs, standstill, statusText, stopBringing, supplyProblem } from "./production";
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

/** Rows of a production's card: what it makes and has, what that earns, what is brought to it, and its switch. `update` keeps the live figures current. */
export function productionRows(world: World, production: Production): { rows: HTMLElement[]; update(): void } {
    const { recipe, inputs } = production;
    const live: (() => void)[] = [];
    const status = element("div", { className: "harvest-status production-status" });
    const problem = element("div", { className: "field-hint harvest-hint production-problem" });
    live.push(() => {
        const still = standstill(world, production);
        write(status, statusText(world, production));
        status.classList.toggle("unpaid", still !== null && still !== "off");
        write(problem, supplyProblem(world, production) ?? "");
        problem.hidden = !problem.textContent;
    });

    const makes = recipe.makes
        .filter(({ good }) => inputs.includes(good))
        .map(({ good, out, yields }) => {
            const told = TOLD[GOODS[good].unit]!;
            return row(measured(good, told), measured(out, told * yields));
        });

    // All it can have, so that one which comes in while the card is open only has to be shown.
    const stockBar = (good: Good, shown: (production: Production) => Good[]) => {
        const level = element("span", {});
        level.style.background = css(GOODS[good].color);
        const amount = element("span", { className: "stock-amount" });
        const node = element("div", { className: "stock-row" }, element("span", {}, GOODS[good].name), element("div", { className: "bar" }, level), amount);
        live.push(() => {
            const [there, room] = [production.stockOf(good), production.capacityOf(good)];
            node.hidden = !shown(production).includes(good);
            const width = `${((there / room) * 100).toFixed(1)}%`;
            if (level.style.width !== width) level.style.width = width;
            write(amount, `${Math.round(there).toLocaleString("en")} of ${amountText(good, room)}`);
        });
        return node;
    };
    const stock = [
        ...recipe.makes.map(({ good }) => stockBar(good, shownInputs)),
        ...[...new Set(recipe.makes.map(({ out }) => out))].map((good) => stockBar(good, shownOutputs)),
    ];

    const gain = element("span", { className: "production-gain" });
    live.push(() => write(gain, formatMoney(monthlyGain(world, production))));

    const supply = inputs.map((good) => {
        const box = element("input", { type: "checkbox", checked: !production.unsupplied.has(good) });
        box.addEventListener("change", () => setSupplied(world, production, good, box.checked));
        const button = element("button", { className: "button bring" });
        button.addEventListener("click", () => {
            if (production.asked[good] === undefined) bring(world, production, good);
            else stopBringing(world, production, good);
        });
        const coming = element("span", { className: "field-hint muted supply-coming" });
        live.push(() => {
            const asked = production.asked[good] !== undefined;
            const why = asked ? null : bringProblem(world, production, good);
            write(button, asked ? "Stop" : "Bring");
            button.disabled = why !== null;
            button.title = why ?? (asked ? "Bring no more. What is on the road still comes" : `Fetch ${goodName(good)} until it is full`);
            const amount = comingTo(world, production, good);
            write(coming, amount >= 1 ? `${amountText(good, amount)} on the way` : asked ? (requestProblem(world, { good, to: production, amount: production.spaceFor(good), least: 1 }) ?? "Waiting for a vehicle") : "");
            coming.hidden = !coming.textContent;
        });
        const label = element("label", { className: "filter-row", title: "Have it brought from your stores whenever there is room. What a market is to buy a set amount of is left there" }, box, `Keep ${goodName(good)} supplied`);
        return element("div", { className: "supply-row" }, label, button, coming);
    });

    const takes =
        production instanceof SeedPlant
            ? [
                  section("Makes seed of"),
                  element(
                      "div",
                      { className: "takes-row" },
                      ...GRAINS.map((grain) => {
                          const button = element("button", { className: `button${grain === production.takes ? " active" : ""}`, title: "What it still has of another grain is worked up as well" }, CROP_TYPES[grain].grain);
                          button.addEventListener("click", () => setTakes(world, production, grain));
                          return button;
                      }),
                  ),
              ]
            : [];

    const power = element("button", { className: "button production-switch", title: production.on ? "It stands still, costs nothing, and nothing more is brought by itself" : "" }, production.on ? "Switch off" : "Switch on");
    power.addEventListener("click", () => setSwitched(world, production, !production.on));

    const update = () => live.forEach((show) => show());
    update();
    const cost = runningCost(world, production);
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
            row("Works up", inputs.length > 1 ? `${amountText(inputs[0]!, recipe.rate)} grain` : measured(inputs[0]!, recipe.rate)),
            row("Running cost", formatMoney(cost), "Paid for the time it works: it costs nothing while it stands still"),
            row(production instanceof SeedPlant ? "Saves" : "Earns", gain, production instanceof SeedPlant ? "Next to buying the seed, less what the grain is worth and the running cost" : "What it adds to the worth of what it works up at usual prices, less the running cost"),
            section("Supply"),
            ...supply,
            power,
        ],
        update,
    };
}
