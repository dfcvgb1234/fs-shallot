import type { World } from "@dylanebert/shallot";
import { durationText } from "./economy/clock";
import { EVERY, LEAST_LOAN, type Offer, offers, scoreText } from "./economy/credit";
import { borrowable, Loans } from "./economy/loans";
import { formatMoney } from "./economy/money";
import { Intake } from "./planning/intake";
import { askForLoan, LoanDesk, type LoanRequest, requestProblem, takeOffer } from "./loan-desk";
import { element, row } from "./ui-fields";

export const rateText = (rate: number) => `${(rate * 100).toFixed(1)}%`;
export const yearsText = (years: number) => `${years} year${years === 1 ? "" : "s"}`;

/** The button beside one that buys, which opens the loans for the same thing. Left out for what is too small to borrow for. */
export function loanButton(world: World, request: () => LoanRequest): HTMLButtonElement {
    const button = element("button", { className: "button buy-on-loan", title: "Pay in installments, with interest" }, "Buy with a loan…");
    button.addEventListener("click", () => askForLoan(world, request()));
    return button;
}

/** Whether something is dear enough for a loan. */
export const loanFits = (world: World, cost: number) => cost >= LEAST_LOAN && !world.resource(Intake).sandbox;

function offerCard(world: World, offer: Offer, problem: string | null): HTMLElement {
    const { each } = EVERY.find((e) => e.months === offer.every)!;
    const take = element("button", { className: "button primary take-loan", disabled: problem !== null, title: problem ?? "Sign for this loan and buy it" }, "Take this loan");
    take.addEventListener("click", () => takeOffer(world, offer));
    return element(
        "div",
        { className: "loan-offer" },
        element("div", { className: "loan-years" }, yearsText(offer.years), element("span", { className: "muted" }, ` at ${rateText(offer.rate)} a year`)),
        element("div", { className: "loan-payment" }, formatMoney(offer.payment), element("span", { className: "muted" }, ` ${each}`)),
        row("Installments", String(offer.count), "The last one is a little smaller, to come out even"),
        row("First: interest", formatMoney(offer.firstInterest), "Interest is on what you still owe, so its share falls with each installment"),
        row("First: paid down", formatMoney(offer.payment - Math.round(offer.firstInterest))),
        row("All interest", formatMoney(offer.interest)),
        row("All you pay", formatMoney(offer.principal + offer.interest)),
        take,
    );
}

/** The window with the four loans for what is to be bought. */
export function loanWindow(world: World): { node: HTMLElement; update(): void } {
    const desk = world.resource(LoanDesk);
    const loans = world.resource(Loans);
    const title = element("span", { className: "card-title" });
    const close = element("button", { className: "button", title: "Close (Esc)", ariaLabel: "Close" }, "×");
    close.addEventListener("click", () => askForLoan(world, null));
    const often = EVERY.map(({ months, label }) => {
        const button = element("button", { className: "button loan-every" }, label);
        button.addEventListener("click", () => {
            desk.every = months;
            desk.version++;
        });
        return { months, button };
    });
    const cards = element("div", { className: "loan-offers" });
    const problemLine = element("div", { className: "field-hint harvest-hint loan-problem" });
    const about = element("div", { className: "field-hint muted" });
    const node = element(
        "div",
        { className: "sheet loan-window", hidden: true, role: "dialog", ariaLabel: "Buy with a loan" },
        element("div", { className: "card-head" }, title, close),
        element("div", { className: "loan-often" }, element("span", {}, "Pay installments"), ...often.map((o) => o.button)),
        cards,
        problemLine,
        about,
    );
    let shown = "";
    return {
        node,
        update() {
            const { request, every } = desk;
            node.hidden = !request;
            if (!request) return void (shown = "");
            const cost = request.cost();
            const problem = requestProblem(world);
            const most = borrowable(world);
            const key = [desk.version, loans.score, cost, problem, most].join("|");
            if (key === shown) return;
            shown = key;
            title.textContent = `A loan for ${request.label} · ${formatMoney(cost)}`;
            for (const { months, button } of often) button.classList.toggle("active", months === every);
            cards.replaceChildren(...offers(request.kind, cost, every, loans.score).map((offer) => offerCard(world, offer, problem)));
            problemLine.textContent = problem ? `${problem}.` : "";
            problemLine.hidden = !problem;
            about.textContent = `You can borrow ${formatMoney(most)} now. Your credit score is ${loans.score}, ${scoreText(loans.score).toLowerCase()}: a better one lowers the interest. The first installment is due in ${durationText(every)}.`;
        },
    };
}
