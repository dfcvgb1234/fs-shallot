/** What a bank makes of a farm: its credit score, how much it lends, and on what terms. Money is in euros, rates are a year's. */

export const WORST_SCORE = 300;
export const BEST_SCORE = 850;
export const STARTING_SCORE = 650;

/** What moves the score. */
export const SCORE = {
    /** for each month that an installment paid on time covers */
    onTime: 3,
    paidOff: 10,
    /** a month that ends below zero */
    overdrawn: -3,
    missed: -40,
    repossessed: -120,
};

export const clampScore = (score: number) => Math.max(WORST_SCORE, Math.min(BEST_SCORE, score));
/** How good a score is, 0 to 1. */
const standing = (score: number) => (clampScore(score) - WORST_SCORE) / (BEST_SCORE - WORST_SCORE);

export function scoreText(score: number): string {
    return score >= 780 ? "Excellent" : score >= 700 ? "Good" : score >= 620 ? "Fair" : score >= 520 ? "Weak" : "Poor";
}

/** The share of everything a farm has that may be owed, with the worst score and with the best. */
const DEBT_SHARE = [0.4, 0.65] as const;
/** How far below zero the balance may go, as a share of net worth. */
const CREDIT_SHARE = [0.05, 0.15] as const;

const between = ([worst, best]: readonly [number, number], score: number) => worst + (best - worst) * standing(score);

/**
 * The most a farm may owe in all. Banks look at debt against assets: what is borrowed buys something, so with a net worth
 * of `n` and a debt of `d` there are assets of `n + d`, and d / (n + d) may be no more than the share.
 */
export function mostDebt(netWorth: number, score: number): number {
    const share = between(DEBT_SHARE, score);
    return Math.max(0, (netWorth * share) / (1 - share));
}

/** How far below zero the balance may go. */
export const creditLine = (netWorth: number, score: number): number => Math.max(0, netWorth * between(CREDIT_SHARE, score));

/** What is lent for: machines wear out, so they are lent for shorter and at a little more. */
export type LoanKind = "machine" | "property";
export const LOAN_YEARS: Record<LoanKind, readonly [number, number, number, number]> = { machine: [1, 3, 5, 7], property: [5, 10, 15, 20] };
/** The least a bank lends. */
export const LEAST_LOAN = 5_000;

const BASE_RATE = 0.04;
const MACHINE_RATE = 0.01;
const RATE_PER_YEAR = 0.0015;
/** What the worst score adds. */
const RISK_RATE = 0.08;
const OVERDRAFT_RATE = 0.06;

const round = (rate: number) => Math.round(rate * 1000) / 1000;
const risk = (score: number) => RISK_RATE * (1 - standing(score));

/** What a new loan costs. `interest` is what rates are multiplied by in this game (see ./difficulty), here and below. */
export const loanRate = (kind: LoanKind, years: number, score: number, interest = 1): number => round((BASE_RATE + (kind === "machine" ? MACHINE_RATE : 0) + RATE_PER_YEAR * years + risk(score)) * interest);
/** What a balance below zero costs. */
export const overdraftRate = (score: number, interest = 1): number => round((BASE_RATE + OVERDRAFT_RATE + risk(score)) * interest);

/** Months from one installment to the next. */
export type Every = 1 | 3 | 12;
export const EVERY: readonly { months: Every; label: string; each: string }[] = [
    { months: 1, label: "Monthly", each: "a month" },
    { months: 3, label: "Quarterly", each: "a quarter" },
    { months: 12, label: "Yearly", each: "a year" },
];

/** The installment that pays off `owed` in `count` equal ones, in whole euros. */
export function installment(owed: number, rate: number, every: Every, count: number): number {
    const r = (rate * every) / 12;
    return Math.ceil(r > 0 ? (owed * r) / (1 - (1 + r) ** -count) : owed / count);
}

/** What the next installment comes to, and how it splits. The last one is whatever is left. */
export function nextInstallment({ owed, rate, every, payment, left }: { owed: number; rate: number; every: Every; payment: number; left: number }) {
    const interest = (owed * rate * every) / 12;
    const amount = left <= 1 ? owed + interest : Math.min(payment, owed + interest);
    return { amount, interest, principal: amount - interest };
}

/** One way to borrow an amount. */
export interface Offer {
    kind: LoanKind;
    principal: number;
    years: number;
    every: Every;
    rate: number;
    count: number;
    payment: number;
    /** the interest in the first installment; the rest of it pays the loan down */
    firstInterest: number;
    /** all the interest, over the whole loan */
    interest: number;
}

export function makeOffer(kind: LoanKind, principal: number, years: number, every: Every, score: number, interest = 1): Offer {
    const rate = loanRate(kind, years, score, interest);
    const count = (years * 12) / every;
    const payment = installment(principal, rate, every, count);
    let owed = principal;
    let total = 0;
    for (let left = count; left > 0; left--) {
        const next = nextInstallment({ owed, rate, every, payment, left });
        owed -= next.principal;
        total += next.interest;
    }
    return { kind, principal, years, every, rate, count, payment, firstInterest: (principal * rate * every) / 12, interest: total };
}

/** The four loans to choose from. */
export const offers = (kind: LoanKind, principal: number, every: Every, score: number, interest = 1): Offer[] => LOAN_YEARS[kind].map((years) => makeOffer(kind, principal, years, every, score, interest));
