import type { Plugin } from "@dylanebert/shallot";
import { setInputEnabled } from "@dylanebert/shallot/input";
import { look } from "../protocol";

/** Whether an auction has the keys and the mouse. */
const Held = { create: () => ({ held: false }) };

/** While an auction runs the game hears no keys or mouse. */
export const AuctionInputPlugin: Plugin = {
    name: "AuctionInput",
    systems: [
        {
            name: "Auction/Hold",
            update(world) {
                const state = world.resource(Held);
                const live = look(world, "auctionNews")?.live ?? false;
                // Every frame: the menu gives the controls back when it closes.
                if (live) setInputEnabled(world, false);
                else if (state.held) setInputEnabled(world, true);
                state.held = live;
            },
        },
    ],
};
