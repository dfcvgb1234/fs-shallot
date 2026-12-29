import type { World } from "@dylanebert/shallot";
import { type Good, GOODS, worthOf } from "../goods";
import { type Price, STARTING_MONEY } from "./prices";

/**
 * How hard a game is: what some amounts are multiplied by. Every price in ./prices and ../goods is that of a normal game.
 * It can be changed during a game, and then counts from there on: a loan that is signed, a plan that is confirmed, a
 * machine that is ordered and a contract that is offered keep the terms they have.
 */
export interface DifficultyChoice {
    /** euros a new game starts with; it means nothing to a game that goes on */
    money: number;
    /** goods, animals and contracts. Animals are bought at as much more or less, so that nobody can earn by buying them to sell on */
    paid: number;
    /** machines and all that is built */
    buying: number;
    /** wages, supplies, water, soil samples and what productions cost */
    running: number;
    /** what the weather takes off crops */
    weather: number;
    /** the rates of new loans, and of a balance below zero */
    interest: number;
    /** whether the bank takes back what isn't paid for */
    repossession: boolean;
}

export const LEVELS = {
    relaxed: { money: 1_000_000, paid: 1.25, buying: 0.8, running: 0.75, weather: 0.5, interest: 0.5, repossession: false },
    easy: { money: 750_000, paid: 1.1, buying: 0.9, running: 0.9, weather: 0.75, interest: 0.75, repossession: false },
    normal: { money: STARTING_MONEY, paid: 1, buying: 1, running: 1, weather: 1, interest: 1, repossession: true },
    hard: { money: 350_000, paid: 0.9, buying: 1.1, running: 1.15, weather: 1.25, interest: 1.25, repossession: true },
    "very-hard": { money: 250_000, paid: 0.8, buying: 1.25, running: 1.3, weather: 1.5, interest: 1.5, repossession: true },
} as const satisfies Record<string, DifficultyChoice>;
export type Level = keyof typeof LEVELS;
export const LEVEL_LIST = Object.keys(LEVELS) as Level[];

export type Amount = Exclude<keyof DifficultyChoice, "repossession">;
/** How far each amount can be set by hand, and in what steps. */
export const AMOUNTS: Record<Amount, { least: number; most: number; step: number }> = {
    money: { least: 50_000, most: 2_000_000, step: 50_000 },
    paid: { least: 0.5, most: 2, step: 0.05 },
    buying: { least: 0.5, most: 2, step: 0.05 },
    running: { least: 0.5, most: 2, step: 0.05 },
    weather: { least: 0, most: 2, step: 0.05 },
    interest: { least: 0, most: 2, step: 0.05 },
};
export const AMOUNT_LIST = Object.keys(AMOUNTS) as Amount[];

/** The rules of the game that is played. Change them with `setDifficulty` (./loans), so that the bank hears of it. */
export const Difficulty = { create: (): DifficultyChoice => ({ ...LEVELS.normal }) };

/** The level that rules make up, or null when they are the player's own. What a game started with only counts for a new one. */
export function levelOf(choice: DifficultyChoice, { started }: { started: boolean }): Level | null {
    const same = (level: DifficultyChoice) => (Object.keys(level) as (keyof DifficultyChoice)[]).every((key) => (started && key === "money") || level[key] === choice[key]);
    return LEVEL_LIST.find((name) => same(LEVELS[name])) ?? null;
}

/** Rules that were stored, or null when they make no sense. */
export function readDifficulty(stored: unknown): DifficultyChoice | null {
    if (typeof stored !== "object" || stored === null) return null;
    const all = stored as Record<string, unknown>;
    const right = AMOUNT_LIST.every((key) => typeof all[key] === "number" && all[key] >= AMOUNTS[key].least && all[key] <= AMOUNTS[key].most) && typeof all.repossession === "boolean";
    return right ? (Object.fromEntries(Object.keys(LEVELS.normal).map((key) => [key, all[key]])) as unknown as DifficultyChoice) : null;
}

/** A price in whole euros, so many times what it is in a normal game. */
export const scaled = (price: Price, by: number): Price => ({ cost: Math.round(price.cost * by), months: price.months });

/** What a machine or a building costs in this game. */
export const buyingPrice = (world: World, price: Price): Price => scaled(price, world.resource(Difficulty).buying);

/** Euros something costs to keep going in this game. */
export const running = (world: World, euros: number): number => euros * world.resource(Difficulty).running;

/** Euros an amount of a good is usually worth in this game: what it sells for, or what it costs where nobody buys it. */
export function worthHere(world: World, good: Good, amount: number): number {
    const { paid, running } = world.resource(Difficulty);
    return worthOf(good, amount) * (GOODS[good].sold ? paid : running);
}
