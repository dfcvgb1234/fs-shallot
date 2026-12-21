import type { Plugin } from "@dylanebert/shallot";
import { GamePlugin } from "./game";

export const AppPlugin: Plugin = {
    name: "ShallotRtsApp",
    dependencies: [GamePlugin],
};
