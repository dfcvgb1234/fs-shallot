import { type Plugin, resolvePlugins, World } from "@dylanebert/shallot";
import { FarmsPlugin, startOnFarm } from "../bench/farms";
import { SimPlugin } from "../sim";
import { type Changes, Copier } from "../sim/copy";
import { readGround, readSave, type Save } from "../sim/save";
import { prepare, type Start } from "../sim/serve";

/** What the rules start with. */
export type HostStart = Start & {
    /** machines on the farm it starts with, in place of a new game */
    farm?: number;
    /** a saved farm to go on with, in place of a new game */
    save?: Save;
    /** whether the rest of the rules go on when one of them fails, as they do in the game but not in checks */
    carryOn?: boolean;
};

/** All that some plugins are made of, in the order `createApp` starts them. That can't be used here: it waits for the app that is being made. */
function allOf(...plugins: Plugin[]): readonly Plugin[] {
    const all = new Set(plugins);
    for (const plugin of all) for (const other of plugin.dependencies ?? []) all.add(other);
    return resolvePlugins([...all]).plugins;
}

/** The rules of the game at work, in a world of their own: on the page's thread (./local) or on another (./worker). */
export class Host {
    readonly world = new World();
    private readonly plugins = allOf(SimPlugin, FarmsPlugin);
    private readonly copier = new Copier(this.world);

    static async start({ farm, save, carryOn, ...start }: HostStart): Promise<Host> {
        const host = new Host();
        const { world, plugins } = host;
        if (carryOn) world.logAndPauseSystemErrors();
        for (const plugin of plugins) for (const system of plugin.systems ?? []) world.addSystem(system, plugin.name);
        prepare(world, start);
        if (save) readGround(world, save);
        else if (farm) startOnFarm(world, farm);
        for (const plugin of plugins) await plugin.initialize?.(world);
        if (save) readSave(world, save);
        return host;
    }

    /** What changed for the page since it was last asked. */
    changes(): Changes {
        return this.copier.look();
    }

    dispose(): void {
        for (const plugin of this.plugins.toReversed()) plugin.dispose?.(this.world);
        this.world.dispose();
    }
}
