import type { Plugin } from "@dylanebert/shallot";
import type { MapChoice } from "./countryside/choice";
import { LEVELS, readDifficulty } from "./economy/difficulty";
import { Starting } from "./protocol/local";
import { DEFAULT_SETTINGS } from "./terrain";

const STORED_AS = "farm-new-game";

export const NewGame = {
    create: () => ({
        /** whether the page was loaded to start a game on land chosen before */
        chosen: false,
        /** what the farm of that game is called, or "" */
        name: "",
    }),
};

/** The land that was stored, or null when it makes no sense. */
export function readLand(text: string | null): MapChoice | null {
    try {
        const stored = JSON.parse(text ?? "") as Record<string, unknown> | null;
        const known = { ...DEFAULT_SETTINGS, trees: 0, bushes: 0 };
        const right = stored && Object.keys(known).every((key) => Number.isFinite(stored[key]));
        if (!right) return null;
        const land = Object.fromEntries(Object.keys(known).map((key) => [key, stored[key]])) as unknown as Omit<MapChoice, "difficulty">;
        // One stored before there were levels only says whether the bank takes things back.
        return { ...land, difficulty: readDifficulty(stored.difficulty) ?? { ...LEVELS.normal, repossession: stored.repossession !== false } };
    } catch {
        return null;
    }
}

/** Start a new game on some land, with a farm of some name, by loading the page again: nothing of the old farm can be left. Returns false where there is no page. */
export function startOver(land: MapChoice, name = ""): boolean {
    if (typeof sessionStorage === "undefined" || typeof location === "undefined") return false;
    sessionStorage.setItem(STORED_AS, JSON.stringify({ ...land, name }));
    location.reload();
    return true;
}

/** Takes up the land a new game was started on. It has to come before the plugins that build it. */
export const NewGamePlugin: Plugin = {
    name: "NewGame",
    initialize(world) {
        if (typeof sessionStorage === "undefined") return;
        const stored = sessionStorage.getItem(STORED_AS);
        const land = readLand(stored);
        // Only once: loading the page by hand goes to the main menu.
        sessionStorage.removeItem(STORED_AS);
        if (!land) return;
        world.resource(Starting).choice = land;
        const { name } = JSON.parse(stored!) as { name?: unknown };
        Object.assign(world.resource(NewGame), { chosen: true, name: typeof name === "string" ? name : "" });
    },
};
