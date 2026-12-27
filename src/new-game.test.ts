import { expect, test } from "bun:test";
import { readLand, startOver } from "./new-game";
import { DEFAULT_SETTINGS } from "./terrain/generate";

test("the land chosen for a new game is taken up only when all of it is there", () => {
    const land = { ...DEFAULT_SETTINGS, seed: 77, trees: 0.4, bushes: 0.2, repossession: false };
    expect(readLand(JSON.stringify(land))).toEqual(land);
    // What doesn't belong is left out.
    expect(readLand(JSON.stringify({ ...land, extra: 1 }))).toEqual(land);
    // One stored before there was a choice gets the usual rule.
    expect(readLand(JSON.stringify({ ...land, repossession: undefined }))).toEqual({ ...land, repossession: true });
    for (const bad of [null, "", "null", "[]", "{", JSON.stringify({ ...land, size: "large" }), JSON.stringify({ seed: 1 })]) expect(readLand(bad)).toBeNull();
    // Without a page there is nothing to load again.
    expect(startOver(land)).toBe(false);
});
