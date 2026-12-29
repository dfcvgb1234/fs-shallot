import type { World } from "@dylanebert/shallot";
import { look, send } from "./protocol";

const Asked = {
    create: () => ({
        /** whether the plan is to be open, as was asked last, until that is answered */
        open: null as boolean | null,
        /** counts the times it was asked, so that only the answer to the last one ends the wait */
        times: 0,
    }),
};

/** Whether the plan is open, or is about to be: what the player does next goes by what they did last, however busy the rules are. */
export const planOpen = (world: World): boolean => world.resource(Asked).open ?? look(world, "dock")?.planning ?? false;

/** Open the plan or close it. What is in it stays. */
export async function openPlan(world: World, open: boolean): Promise<void> {
    // In the sandbox there is no plan.
    if (look(world, "dock")?.sandbox) return;
    const asked = world.resource(Asked);
    const time = ++asked.times;
    asked.open = open;
    try {
        await send(world, { type: "openPlan", open });
    } finally {
        if (asked.times === time) asked.open = null;
    }
}
