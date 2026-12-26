import type { Plugin } from "@dylanebert/shallot";
import { registerCommands } from "./console/commands";
import { GamePlugin } from "./game";
import { Dock, DockPlugin } from "./dock";
import { Intake } from "./planning/intake";
import { SettingsPlugin } from "./settings";

export const AppPlugin: Plugin = {
    name: "ShallotRtsApp",
    dependencies: [GamePlugin, DockPlugin, SettingsPlugin],
    initialize(world) {
        // `?sandbox` in the address: everything is built and delivered at once, for free.
        world.resource(Intake).sandbox = new URLSearchParams(location.search).has("sandbox");
        // Where there is no plan to open first, the tools are out from the start.
        if (world.resource(Intake).sandbox) world.resource(Dock).panel = "build";
        registerCommands(world);
    },
};
