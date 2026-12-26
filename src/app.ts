import type { Plugin } from "@dylanebert/shallot";
import { registerCommands } from "./console/commands";
import { GamePlugin } from "./game";
import { Intake } from "./planning/intake";

export const AppPlugin: Plugin = {
    name: "ShallotRtsApp",
    dependencies: [GamePlugin],
    initialize(world) {
        // `?sandbox` in the address: everything is built and delivered at once, for free.
        world.resource(Intake).sandbox = new URLSearchParams(location.search).has("sandbox");
        registerCommands(world);
    },
};
