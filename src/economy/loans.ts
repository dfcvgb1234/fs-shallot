import type { Plugin, World } from "@dylanebert/shallot";
import { Intake } from "../planning/intake";
import { StructuresPlugin } from "../structures";
import { type Calendar, Clock, ClockPlugin, gameDelta, MONTH, today } from "./clock";
import { clampScore, creditLine, type Every, installment, LEAST_LOAN, type LoanKind, mostDebt, nextInstallment, type Offer, overdraftRate, SCORE, STARTING_SCORE } from "./credit";
import { Difficulty, type DifficultyChoice } from "./difficulty";
import { canAfford, earn, formatMoney, Money, spend } from "./money";
import { netWorth } from "./net-worth";
import { takeBack } from "./repossession";

/** Late fee, as a share of the installment. */
const LATE_FEE = 0.05;
/** Misses after which the bank lends no more, and gives notice. */
export const MOST_MISSES = 3;
/** Months from its notice until it takes back what the loan paid for. */
const NOTICE = 1;

export interface Loan {
    id: number;
    /** what it paid for */
    label: string;
    kind: LoanKind;
    principal: number;
    rate: number;
    every: Every;
    payment: number;
    /** installments still to come, and when the next one is due */
    left: number;
    due: Calendar;
    /** installments paid on time */
    paid: number;
    /** what is still to be paid down by the installments to come */
    owed: number;
    /** installments that weren't paid, with late fees */
    overdue: number;
    /** times it was missed since it was last caught up with, and when it counts again */
    misses: number;
    missedAgain: Calendar | null;
    /** when the bank comes for what it paid for, once it has given notice */
    takesAt: Calendar | null;
}

export const Loans = {
    create: () => ({
        list: [] as Loan[],
        nextId: 1,
        score: STARTING_SCORE,
        /** interest on the balance below zero, taken when the month ends */
        interest: 0,
        /** months gone by */
        month: 0,
        /** what the bank last had to say, or "" */
        news: "",
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

const loanOf = (world: World, id: number) => world.resource(Loans).list.find((l) => l.id === id);

function tell(world: World, news: string): void {
    const state = world.resource(Loans);
    state.news = news;
    state.version++;
}

export function changeScore(world: World, by: number): void {
    const state = world.resource(Loans);
    state.score = clampScore(state.score + by);
    state.version++;
}

/** All that is owed on loans. */
export const loanDebt = (world: World): number => world.resource(Loans).list.reduce((sum, l) => sum + l.owed + l.overdue, 0);
export const worth = (world: World): number => netWorth(world, loanDebt(world));
/** How far below zero the balance may go now. */
export const creditLimit = (world: World): number => (world.resource(Intake).sandbox ? 0 : creditLine(worth(world), world.resource(Loans).score));
/** How much more the bank would lend. A balance below zero is debt too. */
export function borrowable(world: World): number {
    const debt = loanDebt(world) + Math.max(0, -world.resource(Money).balance);
    return Math.max(0, Math.floor(mostDebt(worth(world), world.resource(Loans).score) - debt));
}

/** Why the bank won't lend an amount, or null. */
export function borrowProblem(world: World, amount: number): string | null {
    if (world.resource(Intake).sandbox) return "Everything is free in the sandbox";
    if (amount < LEAST_LOAN) return `Loans start at ${formatMoney(LEAST_LOAN)}`;
    if (world.resource(Loans).list.some((l) => l.misses >= MOST_MISSES)) return "Pay your overdue installments first";
    const most = borrowable(world);
    if (amount > most) return `The bank lends you ${formatMoney(most)} at most`;
    const { balance, credit } = world.resource(Money);
    if (balance + credit() < 0) return "You are past your credit line";
    return null;
}

/**
 * Buy something on a loan: the bank pays out its price, and `buy` pays for it as always, marking what it bought with the
 * loan. Returns false, changing nothing, when the bank won't or `buy` can't.
 */
export function buyOnLoan(world: World, offer: Offer, label: string, buy: (loan: number) => boolean): boolean {
    const state = world.resource(Loans);
    const { kind, principal, rate, every, payment, count } = offer;
    if (borrowProblem(world, principal)) return false;
    const loan: Loan = { id: state.nextId++, label, kind, principal, rate, every, payment, left: count, due: today(world) + every, paid: 0, owed: principal, overdue: 0, misses: 0, missedAgain: null, takesAt: null };
    state.list.push(loan);
    earn(world, principal);
    const bought = buy(loan.id);
    if (!bought) {
        world.resource(Money).balance -= principal;
        state.list = state.list.filter((l) => l !== loan);
    }
    state.version++;
    return bought;
}

/** Take a loan that is paid off the books. */
function close(world: World, loan: Loan): void {
    const state = world.resource(Loans);
    state.list = state.list.filter((l) => l !== loan);
    state.version++;
}

function caughtUp(loan: Loan): void {
    Object.assign(loan, { overdue: 0, misses: 0, missedAgain: null, takesAt: null });
}

/** Pay money into a loan: what is overdue first, then what is still to come, with smaller installments after. Returns what is left of it. */
export function repay(world: World, id: number, amount: number): number {
    const loan = loanOf(world, id);
    if (!loan) return amount;
    const late = Math.min(loan.overdue, amount);
    loan.overdue -= late;
    if (late > 0 && loan.overdue < 0.005) caughtUp(loan);
    const down = Math.min(loan.owed, amount - late);
    loan.owed -= down;
    if (loan.owed < 0.005 && loan.overdue < 0.005) close(world, loan);
    else if (down > 0) loan.payment = installment(loan.owed, loan.rate, loan.every, Math.max(1, loan.left));
    world.resource(Loans).version++;
    return amount - late - down;
}

/** Why a loan can't be paid off now, or null. */
export function payOffProblem(world: World, id: number): string | null {
    const loan = loanOf(world, id);
    if (!loan) return "That loan is paid off";
    const short = loan.owed + loan.overdue - world.resource(Money).balance;
    return short > 0 ? `You are ${formatMoney(Math.ceil(short))} short` : null;
}

/** Pay off all of a loan at once, from cash. */
export function payOff(world: World, id: number): boolean {
    const loan = loanOf(world, id);
    if (!loan || payOffProblem(world, id) || !spend(world, loan.owed + loan.overdue)) return false;
    // Borrowing and paying back on the same day proves nothing.
    if (loan.paid > 0) changeScore(world, SCORE.paidOff);
    close(world, loan);
    return true;
}

/** Nothing is paid to the bank from below zero, though paying may take the balance there. */
const canPay = (world: World, amount: number) => world.resource(Money).balance >= 0 && canAfford(world, amount);

/** An installment that isn't paid, or still isn't a month later. */
function miss(world: World, loan: Loan, at: Calendar): void {
    loan.misses++;
    loan.missedAgain = at + 1;
    loan.overdue += Math.round(loan.payment * LATE_FEE);
    changeScore(world, SCORE.missed);
    const owes = `${formatMoney(loan.overdue)} is overdue on your loan for ${loan.label}`;
    if (loan.misses === MOST_MISSES && world.resource(Difficulty).repossession) loan.takesAt = at + NOTICE;
    tell(
        world,
        loan.misses < MOST_MISSES
            ? `${owes}. Your credit score drops`
            : loan.takesAt !== null
              ? `${owes}. The bank lends no more, and takes back what it paid for in a month`
              : `${owes}. The bank lends no more until it is paid`,
    );
}

/** Take the installments that are due, and catch up on ones that weren't paid. */
function collect(world: World, loan: Loan, now: Calendar): void {
    if (loan.overdue > 0 && canPay(world, loan.overdue)) {
        spend(world, loan.overdue);
        caughtUp(loan);
        tell(world, `You have caught up on your loan for ${loan.label}`);
    }
    while (loan.left > 0 && loan.due <= now) {
        const at = loan.due;
        const { amount, principal } = nextInstallment(loan);
        loan.owed = loan.left === 1 ? 0 : loan.owed - principal;
        loan.left--;
        loan.due += loan.every;
        world.resource(Loans).version++;
        if (loan.overdue === 0 && canPay(world, amount)) {
            spend(world, amount);
            loan.paid++;
            changeScore(world, SCORE.onTime * loan.every);
        } else {
            const first = loan.overdue === 0;
            loan.overdue += amount;
            if (first) miss(world, loan, at);
        }
    }
    while (loan.missedAgain !== null && loan.missedAgain <= now) miss(world, loan, loan.missedAgain);
    if (loan.owed > 0.005 || loan.overdue > 0.005) return;
    changeScore(world, SCORE.paidOff);
    close(world, loan);
    tell(world, `Your loan for ${loan.label} is paid off`);
}

/** Take back what a loan paid for, once the notice is up. What is out working is waited for. */
function repossess(world: World, loan: Loan): void {
    const { taken, waiting } = takeBack(world, loan.id, () => loan.overdue > 0);
    if (taken.length) {
        changeScore(world, SCORE.repossessed);
        tell(world, `The bank took back ${taken.join(", ")}`);
    }
    if (waiting || !loan.overdue) return;
    loan.takesAt = null;
    if (!taken.length) return;
    // Nothing is left to take: what is short is spread over the installments to come.
    const left = Math.max(loan.left, 12 / loan.every);
    if (loan.left === 0) loan.due = today(world) + loan.every;
    const owed = loan.owed + loan.overdue;
    caughtUp(loan);
    Object.assign(loan, { owed, left, payment: installment(owed, loan.rate, loan.every, left) });
}

/** Change how hard the game is, from now on. When the bank starts to take back what isn't paid for, it gives notice first; when it stops, it takes that back. */
export function setDifficulty(world: World, change: Partial<DifficultyChoice>): void {
    const difficulty = world.resource(Difficulty);
    const before = difficulty.repossession;
    Object.assign(difficulty, change);
    const { list } = world.resource(Loans);
    world.resource(Loans).version++;
    if (difficulty.repossession === before) return;
    for (const loan of list) {
        if (!before && loan.misses >= MOST_MISSES) {
            loan.takesAt = today(world) + NOTICE;
            tell(world, `${formatMoney(loan.overdue)} is overdue on your loan for ${loan.label}. The bank takes back what it paid for in a month`);
        } else if (before) loan.takesAt = null;
    }
}

/** Do the bank's business for `seconds` of game time that just went by. */
export function advanceLoans(world: World, seconds: number): void {
    if (world.resource(Intake).sandbox) return;
    const state = world.resource(Loans);
    const money = world.resource(Money);
    const { interest, repossession } = world.resource(Difficulty);
    const now = today(world);
    if (money.balance < 0) state.interest += (-money.balance * overdraftRate(state.score, interest) * seconds) / (12 * MONTH);
    for (const months = Math.floor(world.resource(Clock).elapsed / MONTH); state.month < months; state.month++) {
        if (money.balance < 0) changeScore(world, SCORE.overdrawn);
        // It is owed whatever the credit line says.
        money.balance -= state.interest;
        state.interest = 0;
    }
    for (const loan of [...state.list]) {
        collect(world, loan, now);
        if (repossession && loan.takesAt !== null && loan.takesAt <= now) repossess(world, loan);
    }
}

export const LoansPlugin: Plugin = {
    name: "Loans",
    dependencies: [ClockPlugin, StructuresPlugin],
    initialize(world) {
        const money = world.resource(Money);
        money.credit = () => creditLimit(world);
        money.repay = (loan, amount) => repay(world, loan, amount);
    },
    systems: [{ name: "Loans/Collect", update: (world) => advanceLoans(world, gameDelta(world)) }],
};
