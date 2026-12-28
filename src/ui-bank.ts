import type { World } from "@dylanebert/shallot";
import { Dock } from "./dock";
import { calendarAt, dateText, MONTH } from "./economy/clock";
import { BEST_SCORE, EVERY, scoreText, WORST_SCORE } from "./economy/credit";
import { formatMoney } from "./economy/money";
import { look, type PanelData, send } from "./protocol";
import { element, row } from "./ui-fields";
import { rateText } from "./ui-loan";

/** Seconds that news from the bank stays up. */
const NEWS_FOR = 12;

/** "14 March, year 1", for a date to come. */
const dayText = (date: number) => dateText((date - calendarAt(0)) * MONTH);

function loanRow(world: World, loan: PanelData<"bank">["loans"][number]): HTMLElement {
    const late = loan.overdue > 0;
    const { problem } = loan;
    const pay = element("button", { className: "button pay-off", disabled: problem !== null, title: problem ?? "Pay all of it back now, without any more interest" }, "Pay off");
    pay.addEventListener("click", () => send(world, { type: "payOff", loan: loan.id }));
    const tag = element("span", { className: "tag" }, late ? "Overdue" : "On time");
    if (late) tag.dataset.tone = "due";
    const { each } = EVERY.find((e) => e.months === loan.every)!;
    const next = loan.left > 0 ? `${formatMoney(loan.next)} on ${dayText(loan.due)}, ${loan.left} to go` : "No installments to come";
    return element(
        "div",
        { className: "loan-row" },
        element("span", { className: "field-name" }, loan.label),
        tag,
        element("span", { className: "field-size" }, formatMoney(loan.owed + loan.overdue)),
        element("span", { className: "loan-note muted" }, `${formatMoney(loan.payment)} ${each} at ${rateText(loan.rate)} · next ${next}`),
        pay,
        ...(late
            ? [element("span", { className: "loan-note harvest-hint" }, `${formatMoney(loan.overdue)} overdue, missed ${loan.misses} time${loan.misses === 1 ? "" : "s"}.${loan.takesAt !== null ? ` The bank takes back what it paid for on ${dayText(loan.takesAt)}.` : ""}`)]
            : []),
    );
}

/** The dock's Bank panel: what the farm is worth, what the bank makes of it, and the loans. */
export function bankPanel(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const total = element("span", { className: "field-size bank-worth", title: "Net worth: all you have, less what you owe" });
    const figures = element("div", { className: "bank-figures" });
    const list = element("div", { className: "list-rows loan-list" });
    const node = element("div", { className: "sheet list-panel bank-panel", hidden: true }, element("div", { className: "card-head" }, element("span", { className: "card-title" }, "Bank"), total), figures, list);
    let shown = "";
    return {
        node,
        update() {
            node.hidden = dock.panel !== "bank";
            if (node.hidden) return;
            const bank = look(world, "bank");
            if (!bank) return;
            const { own, worth, contracts, score, loans } = bank;
            const { wages, productions, watering } = bank.running;
            // What may change all the time counts in whole euros, so that the buttons stay put.
            const key = JSON.stringify([bank.day, contracts, bank.running, score, bank.blocked, Math.round(bank.balance), Math.round(worth), loans]);
            if (key === shown) return;
            shown = key;
            total.textContent = `Worth ${formatMoney(worth)}`;
            figures.replaceChildren(
                element(
                    "div",
                    {},
                    row("Money", formatMoney(bank.balance)),
                    row("Land", formatMoney(own.land)),
                    row("Machines", formatMoney(own.machines), "They lose value with the years"),
                    row("Buildings", formatMoney(own.buildings)),
                    row("Goods and animals", formatMoney(own.goods), "What is in store, and your animals"),
                    row("Loans", formatMoney(-bank.debt)),
                    ...(contracts !== null ? [row("From contracts", element("span", { className: "bank-contracts" }, formatMoney(contracts)), "What neighbours and markets paid you for contracts this year")] : []),
                    row("Running costs", element("span", { className: "bank-running" }, `${formatMoney(wages + productions + watering)} a month`), `Wages ${formatMoney(wages)}, ${formatMoney(productions)} for the productions that work now, and ${formatMoney(watering)} for the sprinklers that run now`),
                ),
                element(
                    "div",
                    {},
                    row("Credit score", element("span", { className: "bank-score" }, `${score} · ${scoreText(score)}`), `From ${WORST_SCORE} to ${BEST_SCORE}. Installments paid on time raise it; missed ones and months below zero lower it`),
                    row("Can borrow", element("span", { className: "bank-borrow" }, formatMoney(bank.borrowable)), "What the bank would still lend you, by your net worth and credit score"),
                    row("Credit line", formatMoney(bank.creditLine), "How far below zero your money can go"),
                    row("Its interest", rateText(bank.overdraftRate), "A year, on money below zero. It is taken when the month ends"),
                ),
            );
            list.replaceChildren(
                ...(bank.blocked ? [element("div", { className: "field-hint harvest-hint" }, "The bank lends no more until your overdue installments are paid.")] : []),
                ...(loans.length
                    ? loans.map((loan) => loanRow(world, loan))
                    : [element("div", { className: "hint" }, "You have no loans. Machines, land and building plans can be bought with one where you buy them.")]),
            );
        },
    };
}

/** What the bank has to say, under the top bar. */
export function bankNote(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const text = element("span", { className: "auction-text bank-text" });
    const show = element("button", { className: "button" }, "Bank");
    show.addEventListener("click", () => (dock.panel = "bank"));
    const close = element("button", { className: "button", ariaLabel: "Close" }, "×");
    close.addEventListener("click", () => send(world, { type: "bankNewsRead" }));
    const node = element("div", { className: "sheet auction-note bank-note", hidden: true, role: "status" }, text, show, close);
    let shown = "";
    let since = 0;
    return {
        node,
        update() {
            const news = look(world, "bankNews");
            if (news === null || news === undefined) return;
            if (news !== shown) {
                shown = news;
                since = world.time.realElapsed;
                node.hidden = !news;
                text.textContent = `${news}.`;
            }
            if (news && world.time.realElapsed - since > NEWS_FOR) send(world, { type: "bankNewsRead" });
        },
    };
}
