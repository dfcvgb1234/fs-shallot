import type { Plugin } from "@dylanebert/shallot";
import { setInputEnabled } from "@dylanebert/shallot/input";
import { AuctionPlugin, Auctions } from "./auction";

/** Whether an auction has the keys and the mouse. */
const Held = { create: () => ({ held: false }) };

/** While an auction runs the game hears no keys or mouse. */
export const AuctionInputPlugin: Plugin = {
    name: "AuctionInput",
    dependencies: [AuctionPlugin],
    systems: [
        {
            name: "Auction/Hold",
            update(world) {
                const state = world.resource(Held);
                const live = world.resource(Auctions).live !== null;
                // Every frame: the menu gives the controls back when it closes.
                if (live) setInputEnabled(world, false);
                else if (state.held) setInputEnabled(world, true);
                state.held = live;
            },
        },
    ],
};
