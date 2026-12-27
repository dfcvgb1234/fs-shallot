import { expect, test } from "bun:test";
import { calendarAt, DAYS_PER_MONTH, MONTH } from "../economy/clock";
import { type DayWeather, dayOf, dayWeather, isWet, monthSpells, spellAt, type WeatherKind, wetShare } from "./spells";

const YEAR = 12 * DAYS_PER_MONTH;
const SEEDS = Array.from({ length: 60 }, (_, i) => i * 7919 + 3);
const inMonths = (from: number, to: number, year: number) => Array.from({ length: (to - from + 1) * DAYS_PER_MONTH }, (_, i) => year * YEAR + from * DAYS_PER_MONTH + i);

test("a map gets the same weather every time, whatever was asked before, and another map gets other weather", () => {
    const days = Array.from({ length: 3 * YEAR }, (_, i) => i);
    const forward = days.map((day) => dayWeather(11, day));
    // Enough others in between that nothing is remembered.
    for (let month = 0; month < 500; month++) monthSpells(12, month);
    const backward = [...days].reverse().map((day) => dayWeather(11, day)).reverse();
    expect(backward).toEqual(forward);
    expect(days.map((day) => dayWeather(12, day))).not.toEqual(forward);
});

test("spells last two to five days, and the next one is always another kind", () => {
    for (const seed of SEEDS) {
        let last: WeatherKind | null = null;
        for (let month = 0; month < 36; month++) {
            const spells = monthSpells(seed, month);
            expect(spells.reduce((sum, { days }) => sum + days, 0)).toBe(DAYS_PER_MONTH);
            for (const { kind, days, from } of spells) {
                expect(days).toBeGreaterThanOrEqual(2);
                expect(days).toBeLessThanOrEqual(5);
                expect(kind).not.toBe(last!);
                expect(spellAt(seed, from + days - 1).from).toBe(from);
                last = kind;
            }
        }
    }
});

test("snow and frost come from December to March, storms mostly in autumn, and summers are warm", () => {
    const all = SEEDS.flatMap((seed) => Array.from({ length: 2 * YEAR }, (_, day) => ({ month: Math.floor(day / DAYS_PER_MONTH) % 12, ...dayWeather(seed, day) })));
    const count = (kind: WeatherKind, months: number[]) => all.filter((d) => d.kind === kind && months.includes(d.month)).length / months.length;
    for (const { kind, month } of all) if (kind === "snow" || kind === "frost") expect([11, 0, 1, 2]).toContain(month);
    expect(count("snow", [0, 1])).toBeGreaterThan(0);
    expect(count("storm", [8, 9, 10])).toBeGreaterThan(2 * count("storm", [3, 4, 5]));
    const mean = (of: (d: DayWeather) => number, month: number) => all.filter((d) => d.month === month).reduce((sum, d, _, { length }) => sum + of(d) / length, 0);
    expect(mean((d) => d.temperature, 6)).toBeGreaterThan(16);
    expect(mean((d) => d.temperature, 0)).toBeLessThan(2);
    // About as much rain in a year as in Denmark.
    const year = Array.from({ length: 12 }, (_, month) => mean((d) => d.rain, month) * DAYS_PER_MONTH);
    const sum = year.reduce((a, b) => a + b, 0);
    expect(sum).toBeGreaterThan(550);
    expect(sum).toBeLessThan(1000);
    for (const { kind, rain, temperature } of all) {
        expect(rain > 0).toBe(isWet(kind));
        if (kind === "frost") expect(temperature).toBeLessThanOrEqual(-5);
        if (kind === "snow") expect(temperature).toBeLessThanOrEqual(0);
    }
});

test("a harvest can be got in: most days are dry, and rain never lasts", () => {
    for (const month of [6, 7, 8, 9]) {
        const wet = SEEDS.flatMap((seed) => [0, 1, 2].map((year) => inMonths(month, month, year).filter((day) => isWet(dayWeather(seed, day).kind)).length));
        const share = wet.reduce((a, b) => a + b, 0) / wet.length / DAYS_PER_MONTH;
        expect(share).toBeGreaterThan(0.1);
        // October has only maize to cut.
        expect(share).toBeLessThan(month === 9 ? 0.34 : 0.3);
        expect(share).toBeCloseTo(wetShare(month), 1);
    }
    // A crop has two months to be cut in, and never less than half of that is dry.
    for (const month of [6, 7, 8])
        for (const seed of SEEDS)
            for (const year of [0, 1, 2]) expect(inMonths(month, month + 1, year).filter((day) => !isWet(dayWeather(seed, day).kind)).length).toBeGreaterThanOrEqual(DAYS_PER_MONTH);
    let longest = 0;
    for (const seed of SEEDS)
        for (const year of [0, 1, 2]) {
            let run = 0;
            for (const day of inMonths(6, 9, year)) {
                run = isWet(dayWeather(seed, day).kind) ? run + 1 : 0;
                longest = Math.max(longest, run);
            }
        }
    expect(longest).toBeLessThanOrEqual(4);
});

test("a day begins where the top bar's date does", () => {
    expect(dayOf(calendarAt(0))).toBe(30);
    expect(dayOf(calendarAt(MONTH / DAYS_PER_MONTH - 1e-3))).toBe(30);
    for (let day = 0; day < 1000; day++) expect(dayOf(calendarAt((day * MONTH) / DAYS_PER_MONTH))).toBe(30 + day);
});
