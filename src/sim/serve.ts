import type { World } from "@dylanebert/shallot";
import type { Transport } from "../protocol";
import { perform } from "./commands";
import { panelData } from "./panels";

/** The way to rules on the same thread. All that passes is copied, as it is between threads, so that nobody holds on to what belongs to the other side. */
export const inProcess = (world: World): Transport => ({
    send: async (command) => perform(world, structuredClone(command)),
    look: (panel, ...subject) => structuredClone(panelData(world, panel, ...structuredClone(subject))),
});
