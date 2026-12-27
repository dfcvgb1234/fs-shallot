import { expect, test } from "bun:test";
import { BEST_SCORE, creditLine, EVERY, installment, LOAN_YEARS, loanRate, makeOffer, mostDebt, nextInstallment, offers, overdraftRate, STARTING_SCORE, WORST_SCORE } from "./credit";

test("installments are those of an annuity, and pay off just what was borrowed", () => {
    // €100,000 at 6% over 10 years is €1,110.21 a month.
    expect(installment(100_000, 0.06, 1, 120)).toBe(1111);
    expect(installment(1200, 0, 1, 12)).toBe(100);
    for (const { months } of EVERY)
        for (const kind of ["machine", "property"] as const)
            for (const offer of offers(kind, 87_654, months, 500)) {
                let owed = offer.principal;
                let paid = 0;
                for (let left = offer.count; left > 0; left--) {
                    const next = nextInstallment({ ...offer, owed, left });
                    // All alike, but for the last.
                    if (left > 1) expect(next.amount).toBe(offer.payment);
                    else expect(next.amount).toBeLessThanOrEqual(offer.payment);
                    owed -= next.principal;
                    paid += next.amount;
                }
                expect(owed).toBeCloseTo(0, 6);
                expect(paid).toBeCloseTo(offer.principal + offer.interest, 4);
            }
});

test("there are four loans for each kind of thing, dearer the longer they run", () => {
    for (const kind of ["machine", "property"] as const) {
        const list = offers(kind, 50_000, 1, STARTING_SCORE);
        expect(list.map((o) => o.count)).toEqual(LOAN_YEARS[kind].map((years) => years * 12));
        for (let i = 1; i < 4; i++) {
            expect(list[i]!.rate).toBeGreaterThan(list[i - 1]!.rate);
            expect(list[i]!.payment).toBeLessThan(list[i - 1]!.payment);
            expect(list[i]!.interest).toBeGreaterThan(list[i - 1]!.interest);
        }
    }
    expect(makeOffer("machine", 50_000, 5, 3, STARTING_SCORE).count).toBe(20);
    expect(makeOffer("machine", 50_000, 1, 12, STARTING_SCORE).count).toBe(1);
});

test("a better score borrows more and pays less", () => {
    expect(mostDebt(500_000, WORST_SCORE)).toBeCloseTo((500_000 * 0.4) / 0.6, 4);
    expect(mostDebt(500_000, STARTING_SCORE)).toBeCloseTo(634_000, -4);
    expect(mostDebt(500_000, BEST_SCORE)).toBeGreaterThan(mostDebt(500_000, STARTING_SCORE));
    expect(creditLine(500_000, STARTING_SCORE)).toBeCloseTo(56_800, -3);
    expect([mostDebt(-1, 700), creditLine(-1, 700)]).toEqual([0, 0]);
    expect(loanRate("property", 5, BEST_SCORE)).toBeCloseTo(0.048, 3);
    expect(loanRate("property", 5, WORST_SCORE)).toBeCloseTo(0.128, 3);
    expect(overdraftRate(STARTING_SCORE)).toBeGreaterThan(loanRate("machine", 7, STARTING_SCORE));
});
