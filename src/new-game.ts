import type { Plugin, World } from "@dylanebert/shallot";
import { Loans } from "./economy/loans";
import { DEFAULT_SETTINGS, Terrain, type TerrainSettings } from "./terrain";
import { Vegetation } from "./vegetation";

/** What a new game is started with: its terrain, how much grows on it, and its rules. */
export interface MapChoice extends TerrainSettings {
    trees: number;
    bushes: number;
    /** whether the bank takes back what isn't paid for */
    repossession: boolean;
}

const STORED_AS = "farm-new-game";

export const NewGame = {
    create: () => ({
        /** whether the page was loaded to start a game on land chosen before */
        chosen: false,
    }),
};

/** The land there is. */
export function currentLand(world: World): MapChoice {
    const { trees, bushes } = world.resource(Vegetation).settings;
    return { ...world.resource(Terrain).settings, trees, bushes, repossession: world.resource(Loans).repossession };
}

/** The land that was stored, or null when it makes no sense. */
export function readLand(text: string | null): MapChoice | null {
    try {
        const stored = JSON.parse(text ?? "") as Record<string, unknown> | null;
        const known = { ...DEFAULT_SETTINGS, trees: 0, bushes: 0 };
        const right = stored && Object.keys(known).every((key) => Number.isFinite(stored[key]));
        if (!right) return null;
        const land = Object.fromEntries(Object.keys(known).map((key) => [key, stored[key]])) as unknown as Omit<MapChoice, "repossession">;
        return { ...land, repossession: stored.repossession !== false };
    } catch {
        return null;
    }
}

/** Start a new game on some land, by loading the page again: nothing of the old farm can be left. Returns false where there is no page. */
export function startOver(land: MapChoice): boolean {
    if (typeof sessionStorage === "undefined" || typeof location === "undefined") return false;
    sessionStorage.setItem(STORED_AS, JSON.stringify(land));
    location.reload();
    return true;
}

/** Takes up the land a new game was started on. It has to come before the plugins that build it. */
export const NewGamePlugin: Plugin = {
    name: "NewGame",
    initialize(world) {
        if (typeof sessionStorage === "undefined") return;
        const land = readLand(sessionStorage.getItem(STORED_AS));
        // Only once: loading the page by hand goes to the main menu.
        sessionStorage.removeItem(STORED_AS);
        if (!land) return;
        const { trees, bushes, repossession, ...terrain } = land;
        Object.assign(world.resource(Terrain).settings, terrain);
        Object.assign(world.resource(Vegetation).settings, { trees, bushes });
        world.resource(Loans).repossession = repossession;
        world.resource(NewGame).chosen = true;
    },
};
