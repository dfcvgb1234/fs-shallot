import type { World } from "@dylanebert/shallot";
import { Clock } from "../economy/clock";
import { Difficulty, type DifficultyChoice } from "../economy/difficulty";
import { setDifficulty } from "../economy/loans";
import { Money } from "../economy/money";
import { requestRegenerate, Terrain, type TerrainSettings } from "../terrain";
import { setVegetation, Vegetation } from "../vegetation";

/** What a game is started with: its terrain, how much grows on it, and its rules. */
export interface MapChoice extends TerrainSettings {
    trees: number;
    bushes: number;
    difficulty: DifficultyChoice;
}

/** The map as it was asked for last. */
export const choiceNow = (world: World): MapChoice => ({ ...world.resource(Terrain).settings, ...world.resource(Vegetation).settings, difficulty: { ...world.resource(Difficulty) } });

/** Settle on a map, before it is made. Returns whether its land is another than was asked for last. */
export function choose(world: World, choice: Partial<MapChoice>): boolean {
    const { trees, bushes, difficulty, ...land } = choice;
    const { settings } = world.resource(Terrain);
    const other = Object.entries(land).some(([key, value]) => settings[key as keyof TerrainSettings] !== value);
    Object.assign(settings, land);
    setVegetation(world, { ...(trees !== undefined && { trees }), ...(bushes !== undefined && { bushes }) });
    if (difficulty) {
        setDifficulty(world, difficulty);
        // A farm that is at work keeps the money it has.
        if (world.resource(Clock).elapsed === 0) world.resource(Money).balance = difficulty.money;
    }
    return other;
}

/** Have a map made in place of the one there is, unless its land is the same. */
export function makeMap(world: World, choice: Partial<MapChoice>): void {
    if (choose(world, choice)) requestRegenerate(world, {}, 0);
}
