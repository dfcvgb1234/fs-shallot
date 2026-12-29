import { AMOUNT_LIST, AMOUNTS, type Amount, type DifficultyChoice, type Level, LEVELS, LEVEL_LIST, levelOf } from "./economy/difficulty";
import { formatMoney } from "./economy/money";
import { element } from "./ui-fields";
import { selectRow, sliderRow, switchRow } from "./ui-settings-rows";

const NAMES: Record<Level, string> = { relaxed: "Relaxed", easy: "Easy", normal: "Normal", hard: "Hard", "very-hard": "Very hard" };

const LABELS: Record<Amount, { label: string; hint: string }> = {
    money: { label: "Starting money", hint: "What you have on the first day" },
    paid: { label: "What you are paid", hint: "For goods, animals and contracts. Animals you buy cost as much more or less" },
    buying: { label: "Machines and building", hint: "Machines, buildings, roads, fences, plants and earthworks" },
    running: { label: "Running costs", hint: "Wages, seed, fertilizer and herbicide, water, soil samples and productions" },
    weather: { label: "Weather damage", hint: "What drought, wet, frost and storms take off your crops" },
    interest: { label: "Interest", hint: "The rates of new loans, and of a balance below zero" },
};

/**
 * How hard a game is: a level, and each of its rules to set by hand. `change` gets what is chosen, all of it with a level.
 * In a game that has `started` there is no starting money.
 */
export function difficultyRows(started: boolean, change: (choice: Partial<DifficultyChoice>) => void): { nodes: HTMLElement[]; show(choice: DifficultyChoice): void } {
    const level = selectRow<Level | "custom">("Difficulty", [...LEVEL_LIST.map((value) => ({ value, text: NAMES[value] })), { value: "custom", text: "Custom" }], (name) => {
        if (name !== "custom") change({ ...LEVELS[name] });
    });
    level.node.classList.add("difficulty");
    // It is what the choices below it make up, not a choice of its own.
    const custom = level.input.options[LEVEL_LIST.length]!;
    const sliders = AMOUNT_LIST.filter((key) => !started || key !== "money").map((key) => {
        const { least, most, step } = AMOUNTS[key];
        // Shares are shown in percent.
        const per = key === "money" ? 1 : 100;
        const row = sliderRow({ ...LABELS[key], min: least * per, max: most * per, step: step * per, unit: "%", ...(key === "money" && { text: formatMoney }) }, (value) => change({ [key]: value / per }));
        return { key, per, row };
    });
    const repossession = switchRow("The bank takes back what isn't paid for", (on) => change({ repossession: on }));
    repossession.node.classList.add("repossession");
    return {
        nodes: [
            level.node,
            ...sliders.map(({ row }) => row.node),
            repossession.node,
            element("div", { className: "hint" }, "Leave a loan overdue for three months, and what it paid for is sold. Without this you only lose credit."),
        ],
        show(choice) {
            const made = levelOf(choice, { started });
            custom.hidden = made !== null;
            level.input.value = made ?? "custom";
            for (const { key, per, row } of sliders) row.show(Math.round(choice[key] * per));
            repossession.input.checked = choice.repossession;
        },
    };
}
