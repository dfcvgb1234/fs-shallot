import type { Plugin, World } from "@dylanebert/shallot";
import { Devices, setInputEnabled } from "@dylanebert/shallot/input";
import { AutoPausePlugin } from "./auto-pause";
import { Build, leavePlanning } from "./build";
import { planOpen } from "./open-plan";
import { Console } from "./console";
import { DepthOfField } from "./depth-of-field";
import { Dock, DockPlugin } from "./dock";
import { LEVELS } from "./economy/difficulty";
import { FrameStats } from "./frame-stats";
import { newWorld } from "./game";
import { applyGameplay, currentGameplay, GAMEPLAY } from "./gameplay";
import { LoanDesk } from "./loan-desk";
import { applyControls, CONTROLS, currentControls } from "./controls";
import type { MapChoice } from "./countryside/choice";
import { startOver } from "./new-game";
import { freeName, leaveAsked, leaveFarm, Saving, tell } from "./saving";
import { CROP_DISTANCES, INTERFACE_SIZES, LEAST_RESOLUTION, Picture, SHADOWS, type Shadows } from "./picture";
import { type Checks, type Group, group, oneOf, readChoices, within, yesNo } from "./preferences";
import { look, send } from "./protocol";
import { confirmRemoval } from "./removal";
import { Shop } from "./shop";
import { Selection } from "./selection";
import { readLayout } from "./shortcuts";
import { applyAudio, AUDIO, currentAudio } from "./sound/volumes";
import { DEFAULT_SETTINGS } from "./terrain";

export type SettingsPage = "graphics" | "audio" | "controls" | "gameplay" | "saves" | "map";

/** A map as it is being thought up on the New map page: nothing of it is real until it is created. */
export type MapDraft = MapChoice;

/** The menu under Esc. */
export const Settings = {
    create: () => ({
        open: false,
        page: "graphics" as SettingsPage,
        draft: { ...DEFAULT_SETTINGS, trees: 0, bushes: 0, difficulty: { ...LEVELS.normal } } as MapDraft,
        /** what the farm on it is to be called */
        farmName: "",
        /** goes up when the draft or the page changes other than by its own controls */
        version: 0,
        /** whether the game was paused before the menu paused it */
        paused: false,
        /** whether the game heard keys and mouse before the menu */
        heard: true,
        /** whether something was in hand, selected or open over the map at the last look: Esc is for that first */
        busy: false,
        /** the choices as last stored, by group */
        stored: [] as string[],
    }),
};

/** Open the menu. The game stands still behind it and hears no keys or mouse. */
export function openSettings(world: World): void {
    const state = world.resource(Settings);
    if (state.open) return;
    state.open = true;
    state.paused = look(world, "topBar")?.paused ?? false;
    state.heard = world.resource(Devices).enabled;
    state.draft = look(world, "map")!.choice;
    state.farmName = freeName(world.resource(Saving).list ?? []);
    state.version++;
    tell(world, "");
    send(world, { type: "pause", on: true });
    // Nobody can bid from here.
    send(world, { type: "holdAuction", on: true });
    setInputEnabled(world, false);
}

/** Close the menu; the game goes on, unless it was paused before. */
export function closeSettings(world: World): void {
    const state = world.resource(Settings);
    if (!state.open) return;
    state.open = false;
    send(world, { type: "pause", on: state.paused });
    send(world, { type: "holdAuction", on: false });
    setInputEnabled(world, state.heard);
}

/** Change the map being thought up. */
export function draftMap(world: World, change: Partial<MapDraft>): void {
    const state = world.resource(Settings);
    Object.assign(state.draft, change);
    state.version++;
}

/** Why the drafted map can't be created now, or null. */
export const createProblem = (world: World): string | null => (planOpen(world) ? "Close the plan first: a new map would lose it" : null);

/** Make the drafted map, unless it is the one there is. */
export async function applyDraft(world: World): Promise<void> {
    const { draft } = world.resource(Settings);
    // Somewhere else: look at where it starts.
    if (draft.seed !== look(world, "map")!.choice.seed) await newWorld(world, draft);
    else await send(world, { type: "newMap", choice: draft });
}

/** Start a new game on the drafted map, once the farm there is has been saved. It has to be asked for twice; returns whether it was. */
export function createMap(world: World): boolean {
    if (createProblem(world)) return false;
    const { draft, farmName } = world.resource(Settings);
    const unsaved = leaveAsked(world);
    if (!unsaved && !confirmRemoval(world, "map")) return false;
    if (world.resource(Saving).auto && !unsaved) {
        void leaveFarm(world, () => startOver(draft, farmName));
        return true;
    }
    if (startOver(draft, farmName)) return true;
    // Without a page to load again (checks), at least the land is new.
    applyDraft(world);
    closeSettings(world);
    return true;
}

/** The choices on the Graphics page. */
export interface Graphics {
    depthOfField: boolean;
    blur: number;
    grass: number;
    /** share of the screen's resolution the world is drawn at */
    resolution: number;
    shadows: Shadows;
    cropDistance: number;
    interfaceSize: number;
    fps: boolean;
}

const GRAPHICS: Checks<Graphics> = {
    depthOfField: yesNo,
    blur: within(0, 1),
    grass: within(0, 1),
    resolution: within(LEAST_RESOLUTION, 1),
    shadows: oneOf(SHADOWS),
    cropDistance: within(CROP_DISTANCES.least, CROP_DISTANCES.most),
    interfaceSize: oneOf(INTERFACE_SIZES),
    fps: yesNo,
};

/** The choices that make the picture quicker to draw or finer, set together. High is how a new player has them. */
export const QUALITIES = {
    low: { depthOfField: false, grass: 0.2, shadows: "off", resolution: 0.75, cropDistance: 160 },
    medium: { depthOfField: true, grass: 0.5, shadows: "soft", resolution: 1, cropDistance: 240 },
    high: { depthOfField: true, grass: 0.7, shadows: "sharp", resolution: 1, cropDistance: 320 },
} as const satisfies Record<string, Partial<Graphics>>;
export type Quality = keyof typeof QUALITIES;

/** The quality the choices make up, or null when they are the player's own. */
export function qualityOf(graphics: Graphics): Quality | null {
    const names = Object.keys(QUALITIES) as Quality[];
    return names.find((name) => Object.entries(QUALITIES[name]).every(([key, value]) => graphics[key as keyof Graphics] === value)) ?? null;
}

/** The stored choices that make sense. */
export const readGraphics = (text: string | null): Partial<Graphics> => readChoices(GRAPHICS, text);

export function applyGraphics(world: World, { depthOfField, blur, grass, resolution, shadows, cropDistance, interfaceSize, fps }: Partial<Graphics>): void {
    const effect = world.resource(DepthOfField);
    if (depthOfField !== undefined) effect.enabled = depthOfField;
    if (blur !== undefined) effect.strength = blur;
    const picture = world.resource(Picture);
    if (grass !== undefined) picture.grass = grass;
    if (resolution !== undefined) picture.resolution = resolution;
    if (shadows !== undefined) picture.shadows = shadows;
    if (cropDistance !== undefined) picture.cropDistance = cropDistance;
    if (interfaceSize !== undefined) picture.interfaceSize = interfaceSize;
    if (fps !== undefined) world.resource(FrameStats).shown = fps;
}

export function currentGraphics(world: World): Graphics {
    const { enabled, strength } = world.resource(DepthOfField);
    return { depthOfField: enabled, blur: strength, ...world.resource(Picture), fps: world.resource(FrameStats).shown };
}

/** Everything the player chooses for themselves, kept from one visit to the next. A game's own rules aren't among it. */
const KEPT: readonly Group[] = [
    group({ storedAs: "farm-graphics", checks: GRAPHICS, now: currentGraphics, apply: applyGraphics }),
    group({ storedAs: "farm-audio", checks: AUDIO, now: currentAudio, apply: applyAudio }),
    group({ storedAs: "farm-controls", checks: CONTROLS, now: currentControls, apply: applyControls }),
    group({ storedAs: "farm-gameplay", checks: GAMEPLAY, now: currentGameplay, apply: applyGameplay }),
];

/** Whether Esc has something to put away, deselect or close before it is the menu's turn. */
function busy(world: World): boolean {
    return (
        world.resource(Build).tool !== null ||
        world.resource(Shop).open ||
        world.resource(LoanDesk).request !== null ||
        world.resource(Console).open ||
        world.resource(Selection).target !== null
    );
}

export const SettingsPlugin: Plugin = {
    name: "Settings",
    dependencies: [DockPlugin, AutoPausePlugin],
    initialize(world) {
        world.resource(Settings).stored = KEPT.map((choices) => choices.load(world));
        void readLayout(world);
    },
    systems: [
        {
            name: "Settings/Escape",
            update(world) {
                const state = world.resource(Settings);
                // Many systems put something away on this key, before or after this one: what counts is what there was before it.
                const { busy: wasBusy } = state;
                state.busy = busy(world);
                if (state.open || wasBusy || !world.resource(Devices).keys.pressed.has("Escape")) return;
                const dock = world.resource(Dock);
                if (planOpen(world)) leavePlanning(world);
                else if (dock.panel !== null) dock.panel = null;
                else openSettings(world);
            },
        },
        {
            name: "Settings/Keep",
            update(world) {
                const { stored } = world.resource(Settings);
                for (const [i, choices] of KEPT.entries()) stored[i] = choices.keep(world, stored[i]!);
            },
        },
    ],
};
