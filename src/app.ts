import type { Plugin } from "@dylanebert/shallot";
import { registerCommands } from "./console/commands";
import { GamePlugin } from "./game";
import { Dock, DockPlugin } from "./dock";
import { MainMenuPlugin, openMainMenu } from "./main-menu";
import { Intake } from "./planning/intake";
import { SettingsPlugin } from "./settings";
import { SoundPlugin } from "./sound";

export const AppPlugin: Plugin = {
    name: "ShallotRtsApp",
    dependencies: [GamePlugin, DockPlugin, SettingsPlugin, MainMenuPlugin, SoundPlugin],
    initialize(world) {
        // `?sandbox` in the address: everything is built and delivered at once, for free.
        world.resource(Intake).sandbox = new URLSearchParams(location.search).has("sandbox");
        // It goes straight to the map. Where there is no plan to open first, the tools are out from the start.
        if (world.resource(Intake).sandbox) world.resource(Dock).panel = "build";
        else openMainMenu(world);
        registerCommands(world);
    },
};
