import type { Plugin, World } from "@dylanebert/shallot";
import { inProcess } from "../sim/serve";
import { randomSeed } from "../terrain";
import { connect } from ".";
import { Copy } from "./copy";
import { Host, type HostStart } from "./host";
import { Remote } from "./remote";

/** What the page has a game start with. It is read once, when the rules start. */
export const Starting = {
    create: (): HostStart & {
        /** whether the rules get a thread of their own. Checks go without, so that a step has everything done when it returns. */
        thread?: boolean;
        /** why the saved farm it was to go on with couldn't be opened: it started a new game instead */
        refused?: string;
    } => ({}),
};

const Local = {
    create: () => ({
        /** the rules, when they are on this thread */
        host: null as Host | null,
        step: (_world: World) => {},
        update: (_world: World) => {},
        dispose: () => {},
    }),
};

/** The world the rules are in. For checks alone: the page reaches them through `send` and `look`, and draws from its own copy, which has what is changed here after the next step. */
export function rulesOf(world: World): World {
    const { host } = world.resource(Local);
    if (!host) throw new Error("the rules of the game haven't been started, or are on another thread");
    return host.world;
}

async function startThread(world: World, start: HostStart): Promise<boolean> {
    if (typeof Worker === "undefined") return false;
    let remote: Remote;
    try {
        // The limit is for sharing this thread; on its own it has another.
        remote = await Remote.start({ ...start, budget: undefined });
    } catch (error) {
        console.warn("the rules of the game can't have a thread of their own here, and share that of the page:", error);
        return false;
    }
    const copy = new Copy(world);
    connect(world, remote);
    globalThis.farmUnanswered = () => remote.unanswered;
    Object.assign(world.resource(Local), {
        step(page: World) {
            // What was done since the last frame first, as there is no other step before that is taken in.
            remote.update(page, copy);
            remote.step(page.time.rawDeltaTime, page.recordSink !== undefined);
        },
        update: (page: World) => remote.update(page, copy),
        dispose: () => remote.dispose(),
    });
    return true;
}

async function startHere(world: World, start: HostStart): Promise<void> {
    const host = await Host.start(start);
    const copy = new Copy(world);
    connect(world, inProcess(host.world));
    Object.assign(world.resource(Local), {
        host,
        step(page: World) {
            // The profiler shows each of them too, as a part of this.
            const record = page.recordSink;
            host.world.recordSink = record && ((name, measurement) => record(`Connect/Rules/${name}`, measurement));
            host.world.step(page.time.rawDeltaTime);
        },
        // Copied as it is between threads, so that neither side holds on to what belongs to the other.
        update: () => copy.apply(structuredClone(host.changes())),
        dispose: () => host.dispose(),
    });
}

/**
 * Starts the rules of the game, in a world of their own and on a thread of their own if they are to have one, and
 * connects the page to them. In each frame it first lets them go on, and then brings the page's copy of what it draws up
 * to date. What draws from that, or asks something of the rules as it starts, has to depend on this.
 */
export const ConnectPlugin: Plugin = {
    name: "Connect",
    async initialize(world) {
        const starting = world.resource(Starting);
        const { thread, choice, ...options } = starting;
        // Chance has its say on the page: from there on the same seed gives the same game.
        const start: HostStart = { ...options, choice: { seed: randomSeed(), ...choice } };
        const begin = async (from: HostStart) => (thread && (await startThread(world, from))) || startHere(world, from);
        try {
            await begin(start);
        } catch (error) {
            if (!start.save) throw error;
            console.error("the saved farm can't be opened:", error);
            starting.refused = (error as Error).message;
            await begin({ ...start, save: undefined });
        }
        // It is large, and in the game by now.
        delete starting.save;
        world.resource(Local).update(world);
    },
    systems: [
        { name: "Rules", first: true, update: (world) => world.resource(Local).step(world) },
        { name: "Copy", first: true, update: (world) => world.resource(Local).update(world) },
    ],
    dispose: (world) => world.resource(Local).dispose(),
};
