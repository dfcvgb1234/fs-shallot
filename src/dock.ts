import type { Plugin, World } from "@dylanebert/shallot";
import { Build, BuildPlugin, leavePlanning, setTool } from "./build";
import { Land } from "./countryside/land";
import { Planning, setPlanning } from "./planning";

/** What the dock's buttons open above it, one at a time. */
export type DockPanel = "build" | "fields" | "machines" | "land" | "overlays" | "contracts" | "bank" | "weather";

export const Dock = {
    create: () => ({
        panel: null as DockPanel | null,
        /** whether a plan was open at the last look */
        planned: false,
    }),
};

/** Open one of the dock's panels, or close it if it is open. Building outside the sandbox goes into the plan, so it opens and closes with it. */
export function togglePanel(world: World, panel: DockPanel): void {
    const dock = world.resource(Dock);
    const closing = dock.panel === panel;
    // The tools go away, so the one in hand does too.
    if (closing || panel !== "build") setTool(world, null);
    dock.panel = closing ? null : panel;
    if (panel !== "build") return;
    if (closing) leavePlanning(world);
    else setPlanning(world, true);
    dock.planned = world.resource(Planning).active;
}

/** Open the plan without the tools, or close it. */
export function togglePlan(world: World): void {
    const dock = world.resource(Dock);
    if (world.resource(Planning).active) leavePlanning(world);
    else setPlanning(world, true);
    dock.planned = world.resource(Planning).active;
    if (dock.panel === "build") dock.panel = null;
}

export const DockPlugin: Plugin = {
    name: "Dock",
    dependencies: [BuildPlugin],
    systems: [
        {
            name: "Dock/Follow",
            update(world) {
                const dock = world.resource(Dock);
                const { active } = world.resource(Planning);
                // The first thing a farm needs.
                const land = world.resource(Land);
                if (land.fresh) {
                    land.fresh = false;
                    dock.panel = "land";
                }
                // A plan opened by a key comes with the tools, and so does a tool taken up any other way.
                if ((active && !dock.planned) || world.resource(Build).tool !== null) dock.panel = "build";
                else if (!active && dock.planned && dock.panel === "build") dock.panel = null;
                dock.planned = active;
            },
        },
    ],
};
