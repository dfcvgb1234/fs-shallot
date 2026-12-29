import type { Plugin, World } from "@dylanebert/shallot";
import { planOpen } from "./open-plan";
import { look, send } from "./protocol";

/** What time stops for by itself, as the player chose. */
export const AutoPause = {
    create: () => ({
        /** while the plan is open */
        plan: false,
        /** when an auction is announced */
        auction: false,
        /** when the bank has news */
        bank: false,

        /** whether the plan was open at the last look */
        planned: false,
        /** whether time stands still for the plan, and goes on when it closes: asked for, and then until the player starts it */
        held: "no" as "no" | "asked" | "yes",
        /** the news at the last look, or null when nobody was looking */
        seen: { auction: null as string | null, bank: null as string | null },
    }),
};

async function pauseForPlan(world: World): Promise<void> {
    const state = world.resource(AutoPause);
    state.held = "asked";
    await send(world, { type: "pause", on: true });
    if (state.held === "asked") state.held = "yes";
}

function update(world: World): void {
    const state = world.resource(AutoPause);
    const time = look(world, "topBar");
    if (!time) return;

    const planned = planOpen(world);
    if (planned && !state.planned && state.plan && !time.paused) void pauseForPlan(world);
    // Started again by the player, it is theirs to stop.
    if (state.held === "yes" && !time.paused) state.held = "no";
    if (!planned && state.held !== "no") {
        state.held = "no";
        send(world, { type: "pause", on: false });
    }
    state.planned = planned;

    for (const kind of ["auction", "bank"] as const) {
        const now = !state[kind] ? null : kind === "bank" ? look(world, "bankNews") : auctionAnnounced(world);
        if (now === undefined) continue;
        const before = state.seen[kind];
        state.seen[kind] = now;
        // What was there when the player chose this is no news.
        if (!now || before === null || now === before) continue;
        // It outlasts the plan, should that be open.
        state.held = "no";
        send(world, { type: "pause", on: true });
    }
}

/** Which plot is to be sold, "" when none is, or undefined while that isn't known. */
function auctionAnnounced(world: World): string | undefined {
    const news = look(world, "auctionNews");
    return news ? String(news.coming?.plot ?? "") : undefined;
}

export const AutoPausePlugin: Plugin = {
    name: "AutoPause",
    systems: [{ name: "AutoPause/Update", update }],
};
