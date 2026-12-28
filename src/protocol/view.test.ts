import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

/**
 * The rules have a world of their own, and are to have a thread of their own. The page and the picture have things done
 * and ask what a panel shows through this folder alone, and draw from the page's copy (../sim/copied). In the page's
 * world anything else of the rules is empty, so what isn't copied may not be opened there, nor may the page's `world` be
 * handed to a function of the rules, but for these.
 */

/** They look at what is copied and at nothing else, and change nothing. Before you add one, see that this is so. */
const LOOKING = [
    "animalBarns", "areaAt", "barrierAt", "fieldAt", "planGate", "plotAt", "roadAt", "shownMap", "shownTime", "standingHeight", "structureAt", "thisDay",
    "vehicleOnRay", "weatherNow",
];

/** Not copied as it is, but kept by the copy or from it: see ./copy. */
const KEPT = new Map<string, string[]>([
    ["Ground", ["cover", "roads", "areas", "looks"]],
    ["LastTick", ["before"]],
    ["Terrain", ["map", "shown", "touched"]],
    ["Vegetation", ["obstacles", "obstaclesFor", "mask", "maskFor"]],
]);

/** How something would fit where the player points can't wait for an answer: it is worked out from the copy. */
const PREVIEWS = "protocol/fits.ts";
/** What starts the rules and keeps the copy. */
const KEEPERS = ["protocol/local.ts", "protocol/host.ts", "protocol/copy.ts"];

const SRC = join(import.meta.dir, "..");
const name = (file: string) => relative(SRC, file).replaceAll("\\", "/");

/** Each value a file imports from our own files, by the name it has here, and the file it is from. */
function importsOf(file: string): { names: string[]; from: string }[] {
    const code = readFileSync(file, "utf8");
    return [...code.matchAll(/^(?:import|export)\s+(?:(type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+)?"(\.[^"]*)";/gm)]
        .filter(([, type]) => !type)
        .map(([, , list = "", module]) => {
            const path = join(dirname(file), module!);
            const from = [`${path}.ts`, join(path, "index.ts"), path].find((p) => existsSync(p) && statSync(p).isFile())!;
            const names = list.replace(/[{}]/g, "").split(",").map((n) => n.trim()).filter((n) => n && !n.startsWith("type ")).map((n) => n.split(" as ").at(-1)!.trim());
            return { names, from };
        })
        .filter(({ names }) => names.length > 0);
}

/** All files that some are made of, themselves included. */
function madeOf(...start: string[]): Set<string> {
    const all = new Set(start.map((file) => join(SRC, file)));
    for (const file of all) for (const { from } of importsOf(file)) all.add(from);
    return all;
}

/** The keys that are copied of each resource, by its name. */
const COPIED = new Map([...readFileSync(join(SRC, "sim/copied.ts"), "utf8").matchAll(/^ {4}part\((\w+), ([^)]*)\)/gm)].map(([, resource, keys]) => [resource!, keys!.match(/\w+/g)!]));

/** The keys a file looks up of a resource, where it opens it or by the name it gives it there. */
function keysOf(code: string, resource: string): string[] {
    const open = `world\\.resource\\(${resource}\\)`;
    const dotted = [...code.matchAll(new RegExp(`${open}\\.(\\w+)`, "g"))].map(([, key]) => key!);
    const taken = [...code.matchAll(new RegExp(`\\{([^{}]*)\\} = ${open};`, "g"))].flatMap(([, list]) => list!.split(",").map((key) => key.split(":")[0]!.trim()));
    const named = [...code.matchAll(new RegExp(`const (\\w+) = ${open};`, "g"))].flatMap(({ index, 0: all, 1: own }) => {
        // Up to where the name is given to something else.
        const after = code.slice(index + all.length);
        const until = after.search(new RegExp(`const ${own} =`));
        return [...after.slice(0, until < 0 ? undefined : until).matchAll(new RegExp(`(?<![\\w.])${own}\\.(\\w+)`, "g"))].map(([, key]) => key!);
    });
    return [...dotted, ...taken, ...named].filter(Boolean);
}

test("the page and the picture look at nothing of the rules but the copy", () => {
    const rules = madeOf("sim/index.ts", "sim/serve.ts", "bench/farms.ts");
    const wrong: string[] = [];
    const used = new Set<string>();
    for (const file of madeOf("app.ts", "ui.ts")) {
        if (rules.has(file) || [PREVIEWS, ...KEEPERS].includes(name(file))) continue;
        const code = readFileSync(file, "utf8");
        for (const theirs of importsOf(file).filter(({ from }) => rules.has(from)).flatMap(({ names }) => names)) {
            if (new RegExp(`\\b${theirs}\\(\\s*world\\b(?!\\.)`).test(code)) {
                used.add(theirs);
                if (!LOOKING.includes(theirs)) wrong.push(`${name(file)} hands its world to ${theirs}`);
            }
            if (!new RegExp(`resource\\(${theirs}\\)`).test(code)) continue;
            const keys = [...(COPIED.get(theirs) ?? []), ...(KEPT.get(theirs) ?? [])];
            if (!keys.length) wrong.push(`${name(file)} opens ${theirs}`);
            else for (const key of keysOf(code, theirs)) if (!keys.includes(key)) wrong.push(`${name(file)} looks at ${key} of ${theirs}`);
        }
    }
    expect(wrong).toEqual([]);
    expect(LOOKING.filter((name) => !used.has(name))).toEqual([]);
    expect(COPIED.size).toBeGreaterThan(15);
});
