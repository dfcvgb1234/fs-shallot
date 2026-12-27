import { expect, test } from "bun:test";
import { BALE_KINDS, BALE_SIZES, deckSlot, visibleSlots } from "../bales/stack";
import { HayShelter } from "./farm";

test("each bay of a hay shelter takes bales of one size, until it is full", () => {
    for (const kind of BALE_KINDS) {
        const shelter = new HayShelter();
        const room = shelter.roomFor(kind);
        expect(shelter.capacity(kind)).toBe(room * BALE_SIZES[kind].mass);
        expect(shelter.capacity(kind)).toBeGreaterThan(40_000);
        for (let i = 0; i < room; i++) expect(shelter.put(kind)).toBe(true);
        expect(shelter.put(kind)).toBe(false);
        expect([shelter.holds(kind), shelter.roomFor(kind)]).toEqual([room, 0]);
        expect(shelter.straw).toBe(shelter.capacity(kind));
        // They stand between the posts and under the roof.
        for (const { deck, x, count } of shelter.bays)
            for (let i = 0; i < count; i++) {
                const [dx, y, z] = deckSlot(deck, kind, i);
                expect(Math.abs(x + dx) + BALE_SIZES[kind].width / 2).toBeLessThan(shelter.width / 2);
                expect(Math.abs(z) + BALE_SIZES[kind].length / 2).toBeLessThan(shelter.depth / 2 - 0.3);
                expect(y + BALE_SIZES[kind].height / 2).toBeLessThan(4.7);
            }
    }
});

test("sizes don't share a bay, and an emptied one takes any", () => {
    const shelter = new HayShelter();
    for (const kind of BALE_KINDS) expect(shelter.put(kind)).toBe(true);
    expect(shelter.bays.map((bay) => bay.count)).toEqual([1, 1, 1]);
    while (shelter.put("small"));
    const small = shelter.holds("small");
    expect(shelter.take("large")).toBe(true);
    expect(shelter.take("large")).toBe(false);
    expect(shelter.put("small")).toBe(true);
    expect(shelter.holds("small")).toBe(small + 1);
    expect(shelter.holds("medium")).toBe(1);
});

test("hay and straw are counted apart, and share the shelter but no bay", () => {
    const shelter = new HayShelter();
    const all = shelter.roomFor("medium");
    expect([shelter.put("medium", "hay"), shelter.put("medium")]).toEqual([true, true]);
    expect([shelter.hay, shelter.straw]).toEqual([BALE_SIZES.medium.mass, BALE_SIZES.medium.mass]);
    expect(shelter.bays.map((bay) => bay.count)).toEqual([1, 1, 0]);
    // The third bay is open to either.
    expect([shelter.roomFor("medium"), shelter.roomFor("medium", "hay")]).toEqual([(all / 3) * 2 - 1, (all / 3) * 2 - 1]);
    while (shelter.put("medium", "hay"));
    expect([shelter.roomFor("medium", "hay"), shelter.roomFor("medium")]).toEqual([0, all / 3 - 1]);
    expect([shelter.take("medium", "hay"), shelter.take("small", "hay")]).toEqual([true, false]);
    expect(shelter.holds("medium")).toBe(1);
});

test("only the bales that can be seen are drawn", () => {
    const { deck } = new HayShelter().bays[0]!;
    // Nine across, six along: 7 × 4 in each layer have others all round and on them.
    expect(visibleSlots(deck, "small", 54)).toHaveLength(54);
    expect(visibleSlots(deck, "small", 108)).toHaveLength(108 - 28);
    expect(visibleSlots(deck, "medium", 1)).toEqual([0]);
    expect(visibleSlots(deck, "medium", 0)).toEqual([]);
});
