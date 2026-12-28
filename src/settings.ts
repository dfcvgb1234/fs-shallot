import type { Plugin, World } from "@dylanebert/shallot";
import { Devices, setInputEnabled } from "@dylanebert/shallot/input";
import { Areas } from "./areas";
import { Barriers } from "./barriers";
import { Build, leavePlanning } from "./build";
import { Console } from "./console";
import { DepthOfField } from "./depth-of-field";
import { Dock, DockPlugin } from "./dock";
import { Clock } from "./economy/clock";
import { Loans } from "./economy/loans";
import { Fields } from "./fields";
import { FrameStats } from "./frame-stats";
import { newWorld } from "./game";
import { LoanDesk } from "./loan-desk";
import { currentLand, type MapChoice, startOver } from "./new-game";
import { Auctions } from "./countryside/auction";
import { Land } from "./countryside/land";
import { LEAST_RESOLUTION, Picture, SHADOWS, type Shadows } from "./picture";
import { Planning } from "./planning";
import { confirmRemoval } from "./removal";
import { Roads } from "./roads";
import { Shop } from "./shop";
import { Structures } from "./structures";
import { DEFAULT_SETTINGS, requestRegenerate, Terrain, type TerrainSettings } from "./terrain";
import { setVegetation, Vegetation } from "./vegetation";
import { Selection } from "./selection";

export type SettingsPage = "graphics" | "controls" | "map";

/** A map as it is being thought up on the New map page: nothing of it is real until it is created. */
export type MapDraft = MapChoice;

/** The menu under Esc. */
export const Settings = {
    create: () => ({
        open: false,
        page: "graphics" as SettingsPage,
        draft: { ...DEFAULT_SETTINGS, trees: 0, bushes: 0, repossession: true } as MapDraft,
        /** goes up when the draft or the page changes other than by its own controls */
        version: 0,
        /** whether the game was paused before the menu paused it */
        paused: false,
        /** whether the game heard keys and mouse before the menu */
        heard: true,
        /** whether something was in hand, selected or open over the map at the last look: Esc is for that first */
        busy: false,
        /** the graphics choices as last stored */
        stored: "",
    }),
};

/** Open the menu. The game stands still behind it and hears no keys or mouse. */
export function openSettings(world: World): void {
    const state = world.resource(Settings);
    if (state.open) return;
    const clock = world.resource(Clock);
    state.open = true;
    state.paused = clock.paused;
    state.heard = world.resource(Devices).enabled;
    state.draft = currentLand(world);
    state.version++;
    clock.paused = true;
    setInputEnabled(world, false);
}

/** Close the menu; the game goes on, unless it was paused before. */
export function closeSettings(world: World): void {
    const state = world.resource(Settings);
    if (!state.open) return;
    state.open = false;
    world.resource(Clock).paused = state.paused;
    setInputEnabled(world, state.heard);
}

/** Change the map being thought up. */
export function draftMap(world: World, change: Partial<MapDraft>): void {
    const state = world.resource(Settings);
    Object.assign(state.draft, change);
    state.version++;
}

/** Why the drafted map can't be created now, or null. */
export const createProblem = (world: World): string | null => (world.resource(Planning).active ? "Close the plan first: a new map would lose it" : null);

/** Make the drafted map, unless it is the one there is. */
export function applyDraft(world: World): void {
    const { trees, bushes, repossession, ...terrain } = world.resource(Settings).draft;
    const { settings } = world.resource(Terrain);
    const moved = terrain.seed !== settings.seed;
    setVegetation(world, { trees, bushes });
    world.resource(Loans).repossession = repossession;
    if (Object.entries(terrain).every(([key, value]) => settings[key as keyof TerrainSettings] === value)) return;
    requestRegenerate(world, terrain, 0);
    // Somewhere else: look at where it starts.
    if (moved) newWorld(world, terrain.seed);
}

/** Start a new game on the drafted map. It has to be asked for twice; returns whether it was. */
export function createMap(world: World): boolean {
    if (createProblem(world) || !confirmRemoval(world, "map")) return false;
    if (startOver(world.resource(Settings).draft)) return true;
    // Without a page to load again (checks), at least the land is new.
    applyDraft(world);
    closeSettings(world);
    return true;
}

/** The choices kept between visits. */
export interface Graphics {
    depthOfField: boolean;
    blur: number;
    grass: number;
    /** share of the screen's resolution the world is drawn at */
    resolution: number;
    shadows: Shadows;
    fps: boolean;
}

const STORED_AS = "farm-graphics";

/** The stored choices that make sense. */
export function readGraphics(text: string | null): Partial<Graphics> {
    let stored: unknown;
    try {
        stored = JSON.parse(text ?? "");
    } catch {
        return {};
    }
    if (typeof stored !== "object" || stored === null) return {};
    const found = stored as Record<string, unknown>;
    const graphics: Partial<Graphics> = {};
    for (const key of ["depthOfField", "fps"] as const) if (typeof found[key] === "boolean") graphics[key] = found[key];
    for (const key of ["blur", "grass"] as const) {
        const value = found[key];
        if (typeof value === "number" && value >= 0 && value <= 1) graphics[key] = value;
    }
    if (typeof found.resolution === "number" && found.resolution >= LEAST_RESOLUTION && found.resolution <= 1) graphics.resolution = found.resolution;
    if (SHADOWS.includes(found.shadows as Shadows)) graphics.shadows = found.shadows as Shadows;
    return graphics;
}

export function applyGraphics(world: World, { depthOfField, blur, grass, resolution, shadows, fps }: Partial<Graphics>): void {
    const effect = world.resource(DepthOfField);
    if (depthOfField !== undefined) effect.enabled = depthOfField;
    if (blur !== undefined) effect.strength = blur;
    if (grass !== undefined) setVegetation(world, { grass });
    const picture = world.resource(Picture);
    if (resolution !== undefined) picture.resolution = resolution;
    if (shadows !== undefined) picture.shadows = shadows;
    if (fps !== undefined) world.resource(FrameStats).shown = fps;
}

export function currentGraphics(world: World): Graphics {
    const { enabled, strength } = world.resource(DepthOfField);
    return { depthOfField: enabled, blur: strength, grass: world.resource(Vegetation).settings.grass, ...world.resource(Picture), fps: world.resource(FrameStats).shown };
}

/** The browser's storage, or null where there is none or it is not allowed. */
function storage(): Storage | null {
    try {
        return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
        return null;
    }
}

/** Whether Esc has something to put away, deselect or close before it is the menu's turn. */
function busy(world: World): boolean {
    return (
        world.resource(Build).tool !== null ||
        world.resource(Shop).open ||
        world.resource(LoanDesk).request !== null ||
        world.resource(Console).open ||
        world.resource(Selection).vehicle !== 0 ||
        [Fields, Roads, Structures, Areas, Barriers, Land].some((kind) => world.resource(kind as typeof Fields).selected !== 0)
    );
}

export const SettingsPlugin: Plugin = {
    name: "Settings",
    dependencies: [DockPlugin],
    initialize(world) {
        const state = world.resource(Settings);
        try {
            applyGraphics(world, readGraphics(storage()?.getItem(STORED_AS) ?? null));
        } catch {
            // Storage that can't be read holds no choices.
        }
        state.stored = JSON.stringify(currentGraphics(world));
    },
    systems: [
        {
            name: "Settings/Escape",
            update(world) {
                const state = world.resource(Settings);
                world.resource(Auctions).held = state.open;
                // Many systems put something away on this key, before or after this one: what counts is what there was before it.
                const { busy: wasBusy } = state;
                state.busy = busy(world);
                if (state.open || wasBusy || !world.resource(Devices).keys.pressed.has("Escape")) return;
                const dock = world.resource(Dock);
                if (world.resource(Planning).active) leavePlanning(world);
                else if (dock.panel !== null) dock.panel = null;
                else openSettings(world);
            },
        },
        {
            name: "Settings/Keep",
            update(world) {
                const state = world.resource(Settings);
                const text = JSON.stringify(currentGraphics(world));
                if (text === state.stored) return;
                state.stored = text;
                try {
                    storage()?.setItem(STORED_AS, text);
                } catch {
                    // Full or not allowed: the choices last for this visit.
                }
            },
        },
    ],
};
