import { expect, test } from "bun:test";
import { LEVELS } from "./economy/difficulty";
import { readLand, startOver } from "./new-game";
import { DEFAULT_SETTINGS } from "./terrain/generate";

test("the land chosen for a new game is taken up only when all of it is there", () => {
    const land = { ...DEFAULT_SETTINGS, seed: 77, trees: 0.4, bushes: 0.2, difficulty: { ...LEVELS.hard, paid: 0.85 } };
    expect(readLand(JSON.stringify(land))).toEqual(land);
    // What doesn't belong is left out.
    expect(readLand(JSON.stringify({ ...land, extra: 1 }))).toEqual(land);
    // One stored before there were levels is a normal game, with the one rule there was to choose. So is one whose rules make no sense.
    const { difficulty: _, ...old } = land;
    expect(readLand(JSON.stringify({ ...old, repossession: false }))).toEqual({ ...old, difficulty: { ...LEVELS.normal, repossession: false } });
    for (const wrong of [undefined, null, {}, { ...LEVELS.hard, paid: 40 }, { ...LEVELS.hard, money: "all" }, { ...LEVELS.hard, repossession: 1 }])
        expect(readLand(JSON.stringify({ ...land, difficulty: wrong }))).toEqual({ ...land, difficulty: LEVELS.normal });
    for (const bad of [null, "", "null", "[]", "{", JSON.stringify({ ...land, size: "large" }), JSON.stringify({ seed: 1 })]) expect(readLand(bad)).toBeNull();
    // Without a page there is nothing to load again.
    expect(startOver(land)).toBe(false);
});
