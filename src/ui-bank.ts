import type { World } from "@dylanebert/shallot";
import { Contracts, hasContracts } from "./contracts";
import { Dock } from "./dock";
import { calendarAt, Clock, dateText, DAYS_PER_MONTH, MONTH, today } from "./economy/clock";
import { BEST_SCORE, EVERY, nextInstallment, overdraftRate, scoreText, WORST_SCORE } from "./economy/credit";
import { borrowable, creditLimit, type Loan, loanDebt, Loans, MOST_MISSES, payOff, payOffProblem } from "./economy/loans";
import { formatMoney, Money } from "./economy/money";
import { assets, netWorth } from "./economy/net-worth";
import { sprinklerBill } from "./fields/sprinkling";
import { productionBill } from "./production";
import { element, row } from "./ui-fields";
import { rateText } from "./ui-loan";
import { wageBill } from "./workers";

/** Seconds that news from the bank stays up. */
const NEWS_FOR = 12;

/** "14 March, year 1", for a date to come. */
const dayText = (date: number) => dateText((date - calendarAt(0)) * MONTH);

function loanRow(world: World, loan: Loan): HTMLElement {
    const late = loan.overdue > 0;
    const problem = payOffProblem(world, loan.id);
    const pay = element("button", { className: "button pay-off", disabled: problem !== null, title: problem ?? "Pay all of it back now, without any more interest" }, "Pay off");
    pay.addEventListener("click", () => payOff(world, loan.id));
    const tag = element("span", { className: "tag" }, late ? "Overdue" : "On time");
    if (late) tag.dataset.tone = "due";
    const { each } = EVERY.find((e) => e.months === loan.every)!;
    const next = loan.left > 0 ? `${formatMoney(nextInstallment(loan).amount)} on ${dayText(loan.due)}, ${loan.left} to go` : "No installments to come";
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
    const loans = world.resource(Loans);
    const money = world.resource(Money);
    const contracts = world.resource(Contracts);
    const clock = world.resource(Clock);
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
            const own = assets(world);
            const debt = loanDebt(world);
            const worth = netWorth(world, debt);
            const [wages, productions, watering] = [wageBill(world), productionBill(world), sprinklerBill(world)];
            const { year, amount } = contracts.earned;
            const earned = year === Math.floor(today(world) / 12) ? amount : 0;
            const key = [earned, wages, productions, watering, loans.version, Math.round(money.balance), Math.round(worth), Math.floor((clock.elapsed / MONTH) * DAYS_PER_MONTH)].join("|");
            if (key === shown) return;
            shown = key;
            total.textContent = `Worth ${formatMoney(worth)}`;
            const line = creditLimit(world);
            figures.replaceChildren(
                element(
                    "div",
                    {},
                    row("Money", formatMoney(money.balance)),
                    row("Land", formatMoney(own.land)),
                    row("Machines", formatMoney(own.machines), "They lose value with the years"),
                    row("Buildings", formatMoney(own.buildings)),
                    row("Goods and animals", formatMoney(own.goods), "What is in store, and your animals"),
                    row("Loans", formatMoney(-debt)),
                    ...(hasContracts(world) ? [row("From contracts", element("span", { className: "bank-contracts" }, formatMoney(earned)), "What neighbours and markets paid you for contracts this year")] : []),
                    row("Running costs", element("span", { className: "bank-running" }, `${formatMoney(wages + productions + watering)} a month`), `Wages ${formatMoney(wages)}, ${formatMoney(productions)} for the productions that work now, and ${formatMoney(watering)} for the sprinklers that run now`),
                ),
                element(
                    "div",
                    {},
                    row("Credit score", element("span", { className: "bank-score" }, `${loans.score} · ${scoreText(loans.score)}`), `From ${WORST_SCORE} to ${BEST_SCORE}. Installments paid on time raise it; missed ones and months below zero lower it`),
                    row("Can borrow", element("span", { className: "bank-borrow" }, formatMoney(borrowable(world))), "What the bank would still lend you, by your net worth and credit score"),
                    row("Credit line", formatMoney(line), "How far below zero your money can go"),
                    row("Its interest", rateText(overdraftRate(loans.score)), "A year, on money below zero. It is taken when the month ends"),
                ),
            );
            const blocked = loans.list.some((l) => l.misses >= MOST_MISSES);
            list.replaceChildren(
                ...(blocked ? [element("div", { className: "field-hint harvest-hint" }, "The bank lends no more until your overdue installments are paid.")] : []),
                ...(loans.list.length
                    ? loans.list.map((loan) => loanRow(world, loan))
                    : [element("div", { className: "hint" }, "You have no loans. Machines, land and building plans can be bought with one where you buy them.")]),
            );
        },
    };
}

/** What the bank has to say, under the top bar. */
export function bankNote(world: World): { node: HTMLElement; update(): void } {
    const loans = world.resource(Loans);
    const dock = world.resource(Dock);
    const text = element("span", { className: "auction-text bank-text" });
    const show = element("button", { className: "button" }, "Bank");
    show.addEventListener("click", () => (dock.panel = "bank"));
    const close = element("button", { className: "button", ariaLabel: "Close" }, "×");
    close.addEventListener("click", () => (loans.news = ""));
    const node = element("div", { className: "sheet auction-note bank-note", hidden: true, role: "status" }, text, show, close);
    let shown = "";
    let since = 0;
    return {
        node,
        update() {
            const { news } = loans;
            if (news !== shown) {
                shown = news;
                since = world.time.realElapsed;
                node.hidden = !news;
                text.textContent = `${news}.`;
            }
            if (news && world.time.realElapsed - since > NEWS_FOR) loans.news = "";
        },
    };
}
