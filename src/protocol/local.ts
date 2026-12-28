import { type Plugin, resolvePlugins, World } from "@dylanebert/shallot";
import { FarmsPlugin, startOnFarm } from "../bench/farms";
import { SimPlugin } from "../sim";
import { Copier } from "../sim/copy";
import { inProcess, prepare, type Start } from "../sim/serve";
import { connect } from ".";
import { Copy } from "./copy";

/** What the page has a game start with. It is read once, when the rules start. */
export const Starting = {
    create: (): Start & {
        /** machines on the farm it starts with, in place of a new game */
        farm?: number;
        /** whether the rest of the rules go on when one of them fails, as they do in the game but not in checks */
        carryOn?: boolean;
    } => ({}),
};

const Local = { create: () => ({ rules: null as World | null, plugins: [] as readonly Plugin[], update: () => {} }) };

/** The world the rules are in. For checks alone: the page reaches them through `send` and `look`, and draws from its own copy, which has what is changed here after the next step. */
export function rulesOf(world: World): World {
    const { rules } = world.resource(Local);
    if (!rules) throw new Error("the rules of the game haven't been started");
    return rules;
}

/** All that some plugins are made of, in the order `createApp` starts them. That can't be used here: it waits for the app that is being made. */
function allOf(...plugins: Plugin[]): readonly Plugin[] {
    const all = new Set(plugins);
    for (const plugin of all) for (const other of plugin.dependencies ?? []) all.add(other);
    return resolvePlugins([...all]).plugins;
}

/**
 * Runs the rules of the game on this thread, in a world of their own, and connects the page to them. In each frame they
 * go first, and then the page's copy of what it draws is brought up to date. What draws from that, or asks something of
 * the rules as it starts, has to depend on this.
 */
export const ConnectPlugin: Plugin = {
    name: "Connect",
    async initialize(world) {
        const local = world.resource(Local);
        const { farm, carryOn, ...start } = world.resource(Starting);
        const rules = (local.rules = new World());
        if (carryOn) rules.logAndPauseSystemErrors();
        local.plugins = allOf(SimPlugin, FarmsPlugin);
        for (const plugin of local.plugins) for (const system of plugin.systems ?? []) rules.addSystem(system, plugin.name);
        prepare(rules, start);
        if (farm) startOnFarm(rules, farm);
        for (const plugin of local.plugins) await plugin.initialize?.(rules);
        connect(world, inProcess(rules));
        const [copier, copy] = [new Copier(rules), new Copy(world)];
        // Copied as it is between threads, so that neither side holds on to what belongs to the other.
        local.update = () => copy.apply(structuredClone(copier.look()));
        local.update();
    },
    systems: [
        {
            name: "Rules",
            first: true,
            update(world) {
                const { rules } = world.resource(Local);
                // The profiler shows each of them too, as a part of this.
                const record = world.recordSink;
                rules!.recordSink = record && ((name, measurement) => record(`Connect/Rules/${name}`, measurement));
                rules!.step(world.time.rawDeltaTime);
            },
        },
        { name: "Copy", first: true, update: (world) => world.resource(Local).update() },
    ],
    dispose(world) {
        const { rules, plugins } = world.resource(Local);
        if (!rules) return;
        for (const plugin of plugins.toReversed()) plugin.dispose?.(rules);
        rules.dispose();
    },
};
