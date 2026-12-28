import type { Plugin, World } from "@dylanebert/shallot";
import { Build, BuildPlugin, leavePlanning, setTool } from "./build";
import { look, send } from "./protocol";

/** What the dock's buttons open above it, one at a time. */
export type DockPanel = "build" | "fields" | "machines" | "land" | "overlays" | "contracts" | "bank" | "weather";

export const Dock = {
    create: () => ({
        panel: null as DockPanel | null,
        /** whether the plan is open, as last seen or as it was asked to be */
        planned: false,
        /** it was asked to be, and isn't seen to be so yet */
        waiting: false,
    }),
};

/** Open the plan or close it, as the player asked here: that is no news to `Dock/Follow`. */
function openPlan(world: World, open: boolean): void {
    // In the sandbox there is no plan.
    if (look(world, "dock")?.sandbox) return;
    if (open) send(world, { type: "openPlan", open });
    else leavePlanning(world);
    Object.assign(world.resource(Dock), { planned: open, waiting: true });
}

/** Open one of the dock's panels, or close it if it is open. Building outside the sandbox goes into the plan, so it opens and closes with it. */
export function togglePanel(world: World, panel: DockPanel): void {
    const dock = world.resource(Dock);
    const closing = dock.panel === panel;
    // The tools go away, so the one in hand does too.
    if (closing || panel !== "build") setTool(world, null);
    dock.panel = closing ? null : panel;
    if (panel === "build") openPlan(world, !closing);
}

/** Open the plan without the tools, or close it. */
export function togglePlan(world: World): void {
    const dock = world.resource(Dock);
    openPlan(world, !dock.planned);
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
                const farm = look(world, "dock");
                if (!farm) return;
                // The first thing a farm needs.
                if (farm.freshLand) {
                    send(world, { type: "landSeen" });
                    dock.panel = "land";
                }
                if (dock.waiting && farm.planning === dock.planned) dock.waiting = false;
                const active = dock.waiting ? dock.planned : farm.planning;
                // A plan opened by a key comes with the tools, and so does a tool taken up any other way.
                if ((active && !dock.planned) || world.resource(Build).tool !== null) dock.panel = "build";
                else if (!active && dock.planned && dock.panel === "build") dock.panel = null;
                dock.planned = active;
            },
        },
    ],
};
