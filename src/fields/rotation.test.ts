import { expect, test } from "bun:test";
import { cycle, FALLOW_GAIN, FALLOW_MONTHS, firstStep, REPEAT_LOSS, sowEnd, sowFrom, stepEffect, yieldFactor } from "./rotation";

// Months: 0 = January.

test("a bare field begins with what can be sown soonest", () => {
    const steps = ["wheat", "maize", "barley"] as const;
    expect(steps[firstStep(steps, 1.2)]).toBe("barley");
    expect(steps[firstStep(steps, 4.5)]).toBe("maize");
    expect(steps[firstStep(steps, 5)]).toBe("wheat");
    expect(steps[firstStep(steps, 10)]).toBe("barley");
    // Never with a rest, and the first of those that can be sown at once.
    expect(firstStep(["fallow", "wheat"], 2)).toBe(1);
    expect(firstStep(["rye", "wheat"], 8.5)).toBe(0);
});

test("sowing months end at the start of the month after, this year or next", () => {
    expect(sowEnd("barley", 1)).toBe(4);
    expect(sowEnd("barley", 3.99)).toBe(4);
    expect(sowEnd("barley", 4)).toBe(16);
    expect(sowEnd("wheat", 12)).toBe(22);
    // Grass has two stretches of them.
    expect([sowEnd("grass", 2), sowEnd("grass", 4), sowEnd("grass", 9)]).toEqual([4, 9, 16]);
    expect([sowFrom("grass", 0), sowFrom("grass", 5), sowFrom("grass", 8.5), sowFrom("grass", 9)]).toEqual([2, 7, 8.5, 14]);
});

test("a round takes as many years as its crops need", () => {
    expect(cycle(["wheat"])).toEqual({ harvests: 1, years: 1 });
    expect(cycle(["barley", "rye"])).toEqual({ harvests: 2, years: 2 });
    expect(cycle(["wheat", "maize", "barley"])).toEqual({ harvests: 3, years: 3 });
    expect(cycle(["wheat", "fallow"])).toEqual({ harvests: 1, years: 2 });
    expect(cycle(["barley", "fallow"])).toEqual({ harvests: 1, years: 2 });
    expect(cycle(["grass"])).toMatchObject({ harvests: 1 });
    expect(cycle(["grass", "barley"])).toEqual({ harvests: 2, years: 2 });
    expect(cycle(["fallow"])).toEqual({ harvests: 0, years: 0 });
});

test("a crop after itself gives less, and one on rested ground more", () => {
    expect(yieldFactor(null, 0, "wheat", 2)).toBe(1);
    expect(yieldFactor("rye", 0, "wheat", 2)).toBe(1);
    expect(yieldFactor("wheat", 0, "wheat", 2)).toBe(1 - REPEAT_LOSS);
    expect(yieldFactor("wheat", null, "wheat", 50)).toBe(1 - REPEAT_LOSS);
    expect(yieldFactor("wheat", 0, "wheat", FALLOW_MONTHS)).toBe(1 + FALLOW_GAIN);
    expect(yieldFactor("rye", 0, "wheat", FALLOW_MONTHS)).toBe(1 + FALLOW_GAIN);
});

test("the effects are told from the order, the last step coming before the first", () => {
    const steps = ["wheat", "fallow", "barley", "barley", "wheat"] as const;
    expect(steps.map((_, i) => stepEffect(steps, i))).toEqual(["repeat", null, "rested", "repeat", null]);
    expect(stepEffect(["oats"], 0)).toBe("repeat");
    // Grass after grass is the same grass.
    expect(stepEffect(["grass"], 0)).toBeNull();
    expect(yieldFactor("grass", 0, "grass", 2)).toBe(1);
});
