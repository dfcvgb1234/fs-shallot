import type { Plugin } from "@dylanebert/shallot";
import { BenchPlugin } from "./bench";
import { registerCommands } from "./console/commands";
import { GamePlugin } from "./game";
import { Dock, DockPlugin } from "./dock";
import type {} from "./light-drawing";
import { MainMenuPlugin, openMainMenu } from "./main-menu";
import { NewGame, NewGamePlugin } from "./new-game";
import { Starting } from "./protocol/local";
import { beginFarm, OpenSavePlugin, Saving, SavingPlugin } from "./saving";
import { SettingsPlugin } from "./settings";
import { SoundPlugin } from "./sound";

/** Machines on the farm that `?stress=200` in the address starts with, to see how the game keeps up; 0 without. */
const stressed = (): number => {
    const asked = new URLSearchParams(location.search).get("stress");
    return asked === null ? 0 : Math.max(8, Math.min(1000, Number(asked) || 200));
};

/** Milliseconds of a frame that driving gets at most when the rules share the thread of the page (see ./protocol/worker for when they don't): at a high speed on a large farm the clock slows down before the picture does. */
const DRIVING_BUDGET = 8;

/** Before the plugins that make the map. */
const StartPlugin: Plugin = {
    name: "Start",
    initialize(world) {
        // `?sandbox` in the address: everything is built and delivered at once, for free.
        const params = new URLSearchParams(location.search);
        const sandbox = params.has("sandbox");
        // `?onethread`: the rules run on the page's thread, as they do where they can't have their own. To compare the two.
        Object.assign(world.resource(Starting), { sandbox, budget: DRIVING_BUDGET, weather: globalThis.farmWeather !== false, countryside: !stressed(), farm: stressed(), carryOn: true, thread: !params.has("onethread") });
    },
};

export const AppPlugin: Plugin = {
    name: "ShallotRtsApp",
    dependencies: [StartPlugin, NewGamePlugin, OpenSavePlugin, GamePlugin, BenchPlugin, DockPlugin, SettingsPlugin, MainMenuPlugin, SavingPlugin, SoundPlugin],
    initialize(world) {
        registerCommands(world);
        // It goes on where it was.
        if (world.resource(Saving).opened) return;
        const { sandbox } = world.resource(Starting);
        // It goes straight to the map. Where there is no plan to open first, the tools are out from the start.
        if (sandbox) world.resource(Dock).panel = "build";
        if (sandbox || stressed()) beginFarm(world, sandbox ? "Sandbox" : "Large farm", false);
        else if (!world.resource(NewGame).chosen) openMainMenu(world);
    },
};
