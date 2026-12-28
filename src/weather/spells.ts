import { type Calendar, DAYS_PER_MONTH } from "../economy/clock";
import { mulberry32 } from "../terrain/noise";

/**
 * The weather there is: spells of a few days each. All of it follows from the map's seed and the date, so any day can
 * be asked for in any order, and a map always gets the same weather.
 */

export type WeatherKind = "clear" | "cloudy" | "rain" | "storm" | "snow" | "frost";
export const WEATHER_KINDS: readonly WeatherKind[] = ["clear", "cloudy", "rain", "storm", "snow", "frost"];

/** A day, counted from 1 January of year 1. */
export type Day = number;

/** The weather of one day: mm of rain, or of the water in its snow, and the temperature in °C. */
export interface DayWeather {
    kind: WeatherKind;
    rain: number;
    temperature: number;
}

/** Days of the same weather. */
export interface Spell {
    kind: WeatherKind;
    from: Day;
    days: number;
}

const SHORTEST = 2;
const LONGEST = 5;
const LONGEST_STORM = 3;
/** So that a farm gets its harvest in: from July to October spells are no longer than this, and dry days follow every wet one. */
const LONGEST_HARVEST = 4;
const HARVEST_MONTHS = [6, 9] as const;

/** The day a date is in. A hair is added for dates that are the sum of many steps. */
export const dayOf = (now: Calendar): Day => Math.floor(now * DAYS_PER_MONTH + 1e-6);

export const isWet = (kind: WeatherKind): boolean => kind === "rain" || kind === "storm" || kind === "snow";

/** How likely each kind is to come next, by month. */
const LIKELY: Record<WeatherKind, readonly number[]> = {
    //        J    F    M    A    M    J    J    A    S    O    N    D
    clear: [1.0, 1.5, 3.0, 4.0, 5.0, 5.0, 5.0, 5.0, 4.0, 3.0, 2.0, 1.5],
    cloudy: [3.0, 3.0, 3.0, 3.0, 3.0, 3.0, 3.0, 3.0, 3.5, 4.0, 4.0, 3.5],
    rain: [2.0, 1.5, 2.0, 3.0, 2.8, 2.6, 1.7, 1.6, 1.6, 1.7, 3.0, 2.5],
    storm: [1.0, 0.8, 0.7, 0.3, 0.2, 0.5, 0.7, 0.8, 1.1, 1.3, 1.6, 1.2],
    snow: [2.0, 2.0, 1.0, 0, 0, 0, 0, 0, 0, 0, 0, 1.2],
    frost: [2.5, 2.5, 1.0, 0, 0, 0, 0, 0, 0, 0, 0, 1.5],
};
/** °C in the middle of each month. */
const WARMTH = [1, 1, 3.5, 7.5, 12, 15.5, 18, 17.5, 14, 9.5, 5, 2] as const;
/** mm a day, and what each kind takes off or adds to the warmth in winter and in summer. */
const RAIN: Record<WeatherKind, number> = { clear: 0, cloudy: 0, rain: 6, storm: 13, snow: 4, frost: 0 };
const WARMER: Record<WeatherKind, readonly [winter: number, summer: number]> = { clear: [-1, 4], cloudy: [1, 0], rain: [2.5, -2], storm: [3, -1], snow: [-3, -8], frost: [-9, -14] };

const monthOf = (month: number) => ((month % 12) + 12) % 12;
const harvesting = (month: number) => monthOf(month) >= HARVEST_MONTHS[0] && monthOf(month) <= HARVEST_MONTHS[1];

/** Random numbers that belong to one thing on one map. */
export function randomFor(seed: number, what: number, salt: number): () => number {
    let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(what + 0x7ed55d16, 0xc2b2ae35) ^ Math.imul(salt + 1, 0x27d4eb2f);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    return mulberry32(h ^ (h >>> 13));
}

/** How much rain a year's growing season gets next to others: now and then a dry one, or a wet one. */
export function yearRain(seed: number, year: number): number {
    const luck = randomFor(seed, year, 1)();
    return luck < 0.18 ? 0.4 : luck > 0.85 ? 1.5 : 1;
}

/** Pick a kind for a spell of so many days in a month. */
function pickKind(seed: number, month: number, days: number, random: () => number, allowed: (kind: WeatherKind) => boolean): WeatherKind {
    const at = monthOf(month);
    const season = at >= 3 && at <= 7 ? yearRain(seed, Math.floor(month / 12)) : 1;
    const weights = WEATHER_KINDS.map((kind) => {
        if (!allowed(kind)) return 0;
        if (kind === "storm" && days > LONGEST_STORM) return 0;
        return LIKELY[kind][at]! * (kind === "rain" ? season : 1);
    });
    let left = random() * weights.reduce((a, b) => a + b, 0);
    for (const [i, weight] of weights.entries()) {
        left -= weight;
        if (left < 0) return WEATHER_KINDS[i]!;
    }
    return "cloudy";
}

/** The lengths of a month's spells. */
function lengths(seed: number, month: number): number[] {
    const random = randomFor(seed, month, 2);
    const longest = harvesting(month) ? LONGEST_HARVEST : LONGEST;
    const out: number[] = [];
    let left = DAYS_PER_MONTH;
    while (left > longest) {
        const days = Math.min(left - SHORTEST, SHORTEST + Math.floor(random() * (longest - SHORTEST + 1)));
        out.push(days);
        left -= days;
    }
    return [...out, left];
}

/** A month's last weather. It is drawn by itself, so that the next month can go on from it without looking further back. */
function lastKind(seed: number, month: number): WeatherKind {
    return pickKind(seed, month, lengths(seed, month).at(-1)!, randomFor(seed, month, 3), () => true);
}

function spellsOf(seed: number, month: number): Spell[] {
    const random = randomFor(seed, month, 4);
    const all = lengths(seed, month);
    const last = lastKind(seed, month);
    let before = lastKind(seed, month - 1);
    let from = month * DAYS_PER_MONTH;
    return all.map((days, i) => {
        // Never the same twice running, and in the harvest no two wet spells either.
        const fits = (a: WeatherKind, b: WeatherKind, harvest: boolean) => a !== b && !(harvest && isWet(a) && isWet(b));
        const previous = before;
        const harvest = harvesting(month) || (i === 0 && harvesting(month - 1));
        const kind = i === all.length - 1 ? last : pickKind(seed, month, days, random, (k) => fits(k, previous, harvest) && (i < all.length - 2 || fits(k, last, harvesting(month))));
        const spell = { kind, from, days };
        before = kind;
        from += days;
        return spell;
    });
}

/** Months worked out before. */
const known = new Map<string, Spell[]>();

/** The spells of a month, counted from January of year 1. */
export function monthSpells(seed: number, month: number): readonly Spell[] {
    const key = `${seed}:${month}`;
    let spells = known.get(key);
    if (!spells) {
        if (known.size > 400) known.clear();
        known.set(key, (spells = spellsOf(seed, month)));
    }
    return spells;
}

/** The spell a day is in. */
export const spellAt = (seed: number, day: Day): Spell => monthSpells(seed, Math.floor(day / DAYS_PER_MONTH)).findLast((spell) => spell.from <= day)!;

/** °C that a day of the year has on average, whatever the weather. */
export function usualWarmth(day: Day): number {
    const at = day / DAYS_PER_MONTH - 0.5;
    const month = Math.floor(at);
    const t = at - month;
    return WARMTH[monthOf(month)]! * (1 - t) + WARMTH[monthOf(month + 1)]! * t;
}

/** A day of a kind of weather, as warm and wet as that date has it. */
export function dayLike(seed: number, day: Day, kind: WeatherKind): DayWeather {
    const random = randomFor(seed, day, 5);
    const usual = usualWarmth(day);
    const summer = Math.max(0, Math.min(1, usual / 16));
    const [cold, warm] = WARMER[kind];
    let temperature = usual + cold + (warm - cold) * summer + (random() - 0.5) * 4;
    if (kind === "snow") temperature = Math.min(0, temperature);
    if (kind === "frost") temperature = Math.min(-5, temperature);
    return { kind, temperature: Math.round(temperature), rain: RAIN[kind] && Math.round(RAIN[kind] * (0.5 + random())) };
}

/** The weather of a day on a map. */
export const dayWeather = (seed: number, day: Day): DayWeather => dayLike(seed, day, spellAt(seed, day).kind);

/** Share of the days of each month of the year that are wet, over many years and maps. */
const wetShares = new Map<number, number>();
export function wetShare(month: number): number {
    const at = monthOf(month);
    let share = wetShares.get(at);
    if (share === undefined) {
        let wet = 0;
        const years = 300;
        for (let i = 0; i < years; i++) for (const { kind, days } of spellsOf(0x51ed + i * 7, at + 12 * i)) if (isWet(kind)) wet += days;
        wetShares.set(at, (share = wet / (years * DAYS_PER_MONTH)));
    }
    return share;
}
