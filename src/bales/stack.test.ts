import { expect, test } from "bun:test";
import { BALE_KINDS, BALE_SIZES, balesFrom, type Deck, deckCapacity, deckSlot } from "./stack";

const deck: Deck = { width: 2.4, length: 9.6, height: 3.2, floor: 1, middle: -0.5 };

test("a deck takes as many bales as fit on it, or as it carries", () => {
    expect(BALE_KINDS.map((kind) => deckCapacity(deck, kind, 1e9))).toEqual([5 * 8 * 8, 3 * 4 * 4, 3 * 4 * 4]);
    expect(BALE_KINDS.map((kind) => deckCapacity(deck, kind, 3000))).toEqual([115, 12, 10]);
});

test("bales lie in layers on the deck, none over its edge or in another", () => {
    for (const kind of BALE_KINDS) {
        const { height, width, length } = BALE_SIZES[kind];
        const slots = Array.from({ length: deckCapacity(deck, kind, 1e9) }, (_, i) => deckSlot(deck, kind, i));
        for (const [i, [x, y, z]] of slots.entries()) {
            expect(Math.abs(x) + width / 2).toBeLessThanOrEqual(deck.width / 2 + 1e-6);
            expect(Math.abs(z - deck.middle) + length / 2).toBeLessThanOrEqual(deck.length / 2 + 1e-6);
            expect(y - height / 2).toBeGreaterThanOrEqual(deck.floor - 1e-6);
            expect(y + height / 2).toBeLessThanOrEqual(deck.floor + deck.height + 1e-6);
            for (const [a, b, c] of slots.slice(0, i))
                expect(Math.abs(a - x) > width - 1e-6 || Math.abs(b - y) > height - 1e-6 || Math.abs(c - z) > length - 1e-6).toBe(true);
        }
        // From the bottom up, and the front back.
        expect(slots[0]![1]).toBeCloseTo(deck.floor + height / 2);
        expect(slots[0]![2]).toBeGreaterThan(slots.at(-1)![2]);
    }
});

test("a bale is only dropped once there is straw for all of it", () => {
    expect([249, 250, 749.9999999, 1000].map((kg) => balesFrom("medium", kg))).toEqual([0, 1, 3, 4]);
});
