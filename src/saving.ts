import type { Plugin, World } from "@dylanebert/shallot";
import { Countryside } from "./countryside";
import { NewGame } from "./new-game";
import { ask, look, send } from "./protocol";
import { ConnectPlugin, Starting } from "./protocol/local";
import { confirmRemoval, removalAsked } from "./removal";
import { RtsCamera, snapPose } from "./rts-camera";
import { keepSave, listSaves, readFile, removeSave, type Saved, storageProblem } from "./saves";
import { type About, BadSave, formatProblem, fromFile, toFile } from "./sim/save-file";

/** Saving the farm and opening it again, by the player or by the game itself. Where they are kept is in ./saves. */

/** Seconds of play from one save the game makes by itself to the next, until it tries again when the farm couldn't be saved just then, and when there was nowhere to keep it. */
const EVERY = 5 * 60;
const SOON = 5;
const LATER = 60;
/** Which save the page is loaded again for. */
const STORED_AS = "farm-open";

export const Saving = {
    create: () => ({
        /** the farm being played: what all its saves have in common */
        farm: { id: newId(), name: "" },
        /** whether a farm is being played that the game saves by itself */
        auto: false,
        /** whether there is a farm that would be left behind, saved by itself or not: there is none behind the main menu */
        playing: false,
        /** seconds of play until the next save */
        due: EVERY,
        /** whether the farm is being left: it is saved for that once */
        leaving: false,
        /** what is being saved now, or null */
        busy: null as Promise<string | null> | null,
        /** all that is kept, the last one first; null until that is known */
        list: null as Saved[] | null,
        /** how the last thing went that the player asked for, for them to read, or "" */
        told: "",
        /** why the game couldn't save by itself the last time, or "" */
        failed: "",
        /** what is said of the farm the page was loaded for, until it is taken up */
        opened: null as About | null,
        /** goes up with any change of the list or of what is told */
        version: 0,
    }),
};

const newId = (): string => Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join("");

/** "Farm 1", or the first number after it that no farm has. */
export function freeName(saves: readonly Saved[]): string {
    const names = new Set(saves.map(({ about }) => about.farmName));
    for (let i = 1; ; i++) if (!names.has(`Farm ${i}`)) return `Farm ${i}`;
}

/** What a save is called in a list. */
export const nameOf = ({ about, auto }: Pick<Saved, "about" | "auto">): string => about.name || (auto ? "Saved by the game" : "Saved farm");

/** What a file of it is called: readable, and allowed on every computer. */
export const fileName = (about: About): string =>
    `${[about.farmName, about.name || "automatic", about.date].join(" - ").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")}.farm.json`;

export function tell(world: World, text: string): void {
    const state = world.resource(Saving);
    state.told = text;
    state.version++;
}

async function refresh(world: World): Promise<void> {
    const state = world.resource(Saving);
    try {
        state.list = await listSaves();
    } catch (error) {
        state.list = [];
        console.warn("no saved farms can be kept or opened here:", error);
    }
    state.version++;
}

/** Begin a farm that has no saves yet. In the sandbox, and on a farm made to measure with, only the player saves. */
export function beginFarm(world: World, name: string, auto = true): void {
    const state = world.resource(Saving);
    Object.assign(state, { farm: { id: newId(), name: name.trim() || freeName(state.list ?? []) }, auto, playing: true, due: EVERY });
}

/** Save the farm. Resolves to why that couldn't be, or null once it is kept. */
export async function saveFarm(world: World, name = ""): Promise<string | null> {
    const state = world.resource(Saving);
    while (state.busy) await state.busy;
    const auto = !name;
    const save = async () => {
        const { focusX: x, focusZ: z, yaw, distance } = world.resource(RtsCamera);
        state.due = LATER;
        try {
            const made = await ask(world, "save");
            if (made?.problem) state.due = SOON;
            if (!made?.save) return made?.problem ?? "This farm can't be saved";
            const about: About = { format: made.save.format, farm: state.farm.id, farmName: state.farm.name, name, savedAt: Date.now(), ...made.about, view: { x, z, yaw, distance } };
            await keepSave(about, auto, await toFile(about, made.save));
        } catch (error) {
            console.error("the farm couldn't be saved:", error);
            return storageProblem(error);
        }
        state.due = EVERY;
        state.failed = "";
        await refresh(world);
        return null;
    };
    state.busy = save();
    state.version++;
    const problem = await state.busy;
    state.busy = null;
    if (problem && auto) state.failed = problem;
    state.version++;
    return problem;
}

/** What is asked of the player before a farm is left behind that couldn't be saved. */
const LEAVING = "farm";
export const leaveAsked = (world: World): boolean => removalAsked(world, LEAVING);

/** Leave the farm for something else, once it is saved. When it can't be, or isn't by the game, the player has to say so twice. */
export async function leaveFarm(world: World, go: () => void): Promise<void> {
    const state = world.resource(Saving);
    if (state.leaving) return;
    if (leaveAsked(world) || !state.auto) {
        state.leaving = confirmRemoval(world, LEAVING);
        if (state.leaving) go();
        return;
    }
    state.leaving = true;
    const problem = await saveFarm(world);
    if (!problem) return go();
    state.leaving = false;
    tell(world, `The farm isn't saved. ${problem}.`);
    confirmRemoval(world, LEAVING);
}

/** Load the page again for a farm that is kept. Nothing of the one being played can be left. */
async function openFile(world: World, id: string, file: string): Promise<void> {
    try {
        // Said here and now when it can't be.
        await fromFile(file);
    } catch (error) {
        return tell(world, `${error instanceof BadSave ? error.message : `The file can't be read: ${(error as Error).message}`}.`);
    }
    const go = () => {
        sessionStorage.setItem(STORED_AS, id);
        location.assign(location.pathname);
    };
    if (world.resource(Saving).playing) return leaveFarm(world, go);
    go();
}

export async function openSave(world: World, id: string): Promise<void> {
    tell(world, "Opening the farm…");
    try {
        await openFile(world, id, await readFile(id));
    } catch (error) {
        tell(world, `The farm can't be opened: ${(error as Error).message}.`);
    }
}

/** Open a farm from a file of the player's. It is kept with the others, unless it is there already. */
export async function openFrom(world: World, file: File): Promise<void> {
    const state = world.resource(Saving);
    tell(world, "Opening the file…");
    try {
        const text = await file.text();
        const { about } = await fromFile(text);
        const known = state.list?.find((s) => s.about.farm === about.farm && s.about.savedAt === about.savedAt && s.about.name === about.name);
        const { id } = known ?? (await keepSave(about, false, text));
        await refresh(world);
        await openFile(world, id, text);
    } catch (error) {
        tell(world, `${error instanceof BadSave ? error.message : storageProblem(error)}.`);
    }
}

/** Give the player the file of a save, whatever is in it. */
export async function download(world: World, { id, about }: Saved): Promise<void> {
    try {
        const url = URL.createObjectURL(new Blob([await readFile(id)], { type: "application/json" }));
        Object.assign(document.createElement("a"), { href: url, download: fileName(about) }).click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (error) {
        tell(world, `The file can't be read: ${(error as Error).message}.`);
    }
}

/** Throw a save away. It has to be asked for twice. */
export async function deleteSave(world: World, { id }: Saved): Promise<void> {
    if (!confirmRemoval(world, `save ${id}`)) return;
    try {
        await removeSave(id);
    } catch (error) {
        tell(world, `${storageProblem(error)}.`);
    }
    await refresh(world);
}

/** Why a save can't be opened, or null. */
export const openProblem = ({ about }: Saved): string | null => formatProblem(about);

/** Takes up the save the page was loaded for. It has to come before the rules start. */
export const OpenSavePlugin: Plugin = {
    name: "OpenSave",
    async initialize(world) {
        if (typeof sessionStorage === "undefined") return;
        const id = sessionStorage.getItem(STORED_AS);
        // Only once: loading the page by hand goes to the main menu.
        sessionStorage.removeItem(STORED_AS);
        if (!id) return;
        try {
            const { about, save } = await fromFile(await readFile(id));
            world.resource(Starting).save = save;
            world.resource(Saving).opened = about;
        } catch (error) {
            world.resource(Starting).refused = (error as Error).message;
        }
    },
};

/** Look at what the player looked at, with time standing still. */
function takeUp(world: World, { farm, farmName, view }: About): void {
    Object.assign(world.resource(Saving), { farm: { id: farm, name: farmName }, playing: true, auto: !look(world, "dock")?.sandbox });
    send(world, { type: "pause", on: true });
    const camera = world.resource(RtsCamera);
    // It isn't the start of a new game, which the camera would go to.
    camera.starts = world.resource(Countryside).starts;
    if (!view) return;
    Object.assign(camera, { focusX: view.x, focusZ: view.z, yaw: view.yaw, distance: Math.min(view.distance, camera.maxDistance) });
    snapPose(world);
}

export const SavingPlugin: Plugin = {
    name: "Saving",
    dependencies: [ConnectPlugin],
    initialize(world) {
        const state = world.resource(Saving);
        const { refused } = world.resource(Starting);
        if (refused) {
            tell(world, `The farm couldn't be opened: ${refused}. The save is still there.`);
            state.opened = null;
        } else if (state.opened) takeUp(world, state.opened);
        const listed = refresh(world);
        const { chosen, name } = world.resource(NewGame);
        if (chosen) void listed.then(() => beginFarm(world, name));
        if (typeof document === "undefined") return;
        // The last that is heard before a tab is closed, or forgotten on a phone.
        const hidden = () => {
            if (document.visibilityState === "hidden" && state.auto && !state.busy && !state.leaving) void saveFarm(world);
        };
        document.addEventListener("visibilitychange", hidden);
        stop.set(world, () => document.removeEventListener("visibilitychange", hidden));
    },
    systems: [
        {
            name: "Saving/ByItself",
            update(world) {
                const state = world.resource(Saving);
                if (!state.auto || state.busy || state.leaving) return;
                // After one that failed it is tried again also while the game stands still.
                if (state.failed || !look(world, "topBar")?.paused) state.due -= world.time.realDeltaTime;
                if (state.due <= 0) void saveFarm(world);
            },
        },
    ],
    dispose: (world) => stop.get(world)?.(),
};
const stop = new WeakMap<World, () => void>();
