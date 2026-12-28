import type { Plugin } from "@dylanebert/shallot";
import { SimPlugin } from "../sim";
import { inProcess, prepare, type Start } from "../sim/serve";
import { connect } from ".";

/** What the page has a game start with. It is read once, when the rules start. */
export const Starting = { create: (): Start => ({}) };

/** Takes up what the page starts with, and connects it to the rules. What asks something of them as it starts has to depend on this. */
export const ConnectPlugin: Plugin = {
    name: "Connect",
    initialize(world) {
        prepare(world, world.resource(Starting));
        connect(world, inProcess(world));
    },
};

/** Runs the rules on this thread, and connects the page to them. Nothing else of the page may start or hold them. */
export const LocalPlugin: Plugin = {
    name: "Local",
    dependencies: [ConnectPlugin, SimPlugin],
};
