import type { World } from "@dylanebert/shallot";

/** What the rules leave to chance. Each has numbers of its own, so that one more draw for one leaves the others as they were. */
const USES = ["auction", "bays", "market", "planting"] as const;
export type Use = (typeof USES)[number];

/** Where each use's row of random numbers has come to, a whole number each. The same seed and the same game give the same luck. */
export const Chance = { create: () => startOf(0) };

/** Each use's start for a seed, far from those of the others and of the next seed. */
function startOf(seed: number): Record<Use, number> {
    return Object.fromEntries(
        USES.map((use, i) => {
            const h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35);
            return [use, Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0];
        }),
    ) as Record<Use, number>;
}

/** Start every row anew, as a new map does with its own seed. */
export function seedChance(world: World, seed: number): void {
    Object.assign(world.resource(Chance), startOf(seed));
}

/** The random numbers for a use, from 0 up to 1: in place of `Math.random`, which no rule may use. */
export function chance(world: World, use: Use): () => number {
    const state = world.resource(Chance);
    return () => {
        // As `mulberry32` in ../terrain/noise, but for its state, which is kept where it can be read.
        const a = (state[use] = (state[use] + 0x6d2b79f5) >>> 0);
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
