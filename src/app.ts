import type { Plugin } from "@dylanebert/shallot";
import { BenchPlugin, startOnFarm } from "./bench";
import { registerCommands } from "./console/commands";
import { Countryside } from "./countryside";
import { Clock } from "./economy/clock";
import { GamePlugin } from "./game";
import { Dock, DockPlugin } from "./dock";
import { MainMenuPlugin, openMainMenu } from "./main-menu";
import { NewGame, NewGamePlugin } from "./new-game";
import { Intake } from "./planning/intake";
import { SettingsPlugin } from "./settings";
import { SoundPlugin } from "./sound";

/** Machines on the farm that `?stress=200` in the address starts with, to see how the game keeps up; 0 without. */
const stressed = (): number => {
    const asked = new URLSearchParams(location.search).get("stress");
    return asked === null ? 0 : Math.max(8, Math.min(1000, Number(asked) || 200));
};

/** Milliseconds of a frame that driving gets at most: at a high speed on a large farm the clock slows down before the picture does. */
const DRIVING_BUDGET = 8;

/** Before the plugins that make the map. */
const StressPlugin: Plugin = {
    name: "Stress",
    initialize(world) {
        if (stressed()) startOnFarm(world, stressed());
    },
};

export const AppPlugin: Plugin = {
    name: "ShallotRtsApp",
    dependencies: [StressPlugin, NewGamePlugin, GamePlugin, BenchPlugin, DockPlugin, SettingsPlugin, MainMenuPlugin, SoundPlugin],
    initialize(world) {
        // `?sandbox` in the address: everything is built and delivered at once, for free.
        world.resource(Intake).sandbox = new URLSearchParams(location.search).has("sandbox");
        world.resource(Clock).budget = DRIVING_BUDGET;
        world.resource(Countryside).enabled = !stressed();
        // It goes straight to the map. Where there is no plan to open first, the tools are out from the start.
        if (world.resource(Intake).sandbox) world.resource(Dock).panel = "build";
        else if (!world.resource(NewGame).chosen && !stressed()) openMainMenu(world);
        registerCommands(world);
    },
};
