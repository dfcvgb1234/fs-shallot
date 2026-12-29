import type { World } from "@dylanebert/shallot";
import { Driving } from "../vehicles";
import { Structures } from ".";
import type { Structure } from "./structure";

/** The lists made in the frame's driving so far, and what they were made of. */
const Kept = { create: () => ({ lists: new Map<unknown, readonly Structure[]>(), run: -1, of: [] as readonly Structure[], length: 0 }) };

/**
 * Every finished building of a kind, or section of one (see `Structure.sections`). While machines are driven nothing is finished and every search for work asks, so
 * a list is made once a frame then. Pass the same function each time, not a new one: the list is kept by it.
 */
export function finished<S extends Structure>(world: World, kind: (structure: Structure) => structure is S): readonly S[] {
    const { list } = world.resource(Structures);
    const find = () => {
        const found: S[] = [];
        for (const structure of list) {
            if (structure.construction !== null) continue;
            if (kind(structure)) found.push(structure);
            for (const section of structure.sections) if (kind(section)) found.push(section);
        }
        return found;
    };
    const { on, run } = world.resource(Driving);
    if (!on) return find();
    const kept = world.resource(Kept);
    if (kept.run !== run || kept.of !== list || kept.length !== list.length) {
        kept.lists.clear();
        Object.assign(kept, { run, of: list, length: list.length });
    }
    let known = kept.lists.get(kind) as readonly S[] | undefined;
    if (!known) kept.lists.set(kind, (known = find()));
    return known;
}
