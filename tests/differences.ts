import type { World } from "@dylanebert/shallot";
import { COPIED, rootsOf } from "../src/sim/copied";
import { GRIDS } from "../src/sim/copy";
import { Ground, Terrain } from "../src/terrain";

/** Where a copy differs from what it is of, but for functions: the rules' own are nothing to the page. */
export function differences(world: World, page: World): string[] {
    const out: string[] = [];
    const seen = new Map<object, object>();
    const compare = (a: unknown, b: unknown, at: string): void => {
        if (Object.is(a, b) || typeof a === "function" || out.length > 10) return;
        if (typeof a !== "object" || typeof b !== "object" || !a || !b || a.constructor !== b.constructor) return void out.push(`${at}: ${a} is ${b}`);
        // One thing that hangs from two others does so in the copy as well; lists of numbers may be there twice.
        if (seen.has(a) && !Array.isArray(a)) return seen.get(a) === b ? undefined : void out.push(`${at} is another`);
        seen.set(a, b);
        if (a instanceof Set) return void ([...a].join() !== [...(b as typeof a)].join() && out.push(`${at}: another set`));
        const own = (key: unknown) => typeof (a as Record<string, unknown>)[key as string] !== "function";
        const [ofA, ofB] = [a, b].map((o) => (o instanceof Map ? [...o] : Object.entries(o).filter(([key]) => own(key))));
        if (ofA!.length !== ofB!.length) out.push(`${at}: ${ofA!.length} are ${ofB!.length}`);
        const there = new Map(ofB as [unknown, unknown][]);
        for (const [key, value] of ofA as [unknown, unknown][]) compare(value, there.get(key), `${at}.${key}`);
    };
    const copies = rootsOf(page);
    for (const [i, root] of rootsOf(world).entries()) for (const key of COPIED[i]!.keys) compare(root[key], copies[i]![key], `${i}.${key}`);
    for (const name of ["map", "shown"] as const) {
        const [a, b] = [world, page].map((w) => w.resource(Terrain)[name]);
        if (!a || !b) {
            if (a !== b) out.push(`${name} is missing`);
            continue;
        }
        if (Buffer.compare(new Uint8Array(a.heights.buffer), new Uint8Array(b.heights.buffer))) out.push(`${name} has other heights`);
        if (Buffer.compare(new Uint8Array(a.waterDistance.buffer), new Uint8Array(b.waterDistance.buffer))) out.push(`${name} has other water`);
        if (a.min !== b.min || a.max !== b.max || a.settings.size !== b.settings.size) out.push(`${name} has another range`);
    }
    for (const name of GRIDS) {
        const [a, b] = [world, page].map((w) => w.resource(Ground)[name]);
        if (a!.size !== b!.size || a!.pages.size !== b!.pages.size) out.push(`${name}: ${a!.pages.size} pages are ${b!.pages.size}`);
        for (const { px, pz, data } of a!.pages.values()) if (Buffer.compare(new Uint8Array(data.buffer), new Uint8Array(b!.pageAt(px, pz)?.data.buffer ?? new ArrayBuffer(0)))) out.push(`${name}: another page ${px} ${pz}`);
    }
    if (Buffer.compare(world.resource(Ground).looks.data, page.resource(Ground).looks.data)) out.push("fields look different");
    return out;
}
