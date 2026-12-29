import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileOf, importsOf, SRC } from "../../tests/imports";

/** The rules must run without a graphics device, in a worker and in tests: nothing they are made of may import what draws, the page, or the keys and mouse. */

/** Our own files that draw or listen, by how they are named. */
const OUTSIDE = /^(view|sound|console|bench)\/|^(ui|main|game|build|dock|shop|saves|saving|settings|preferences|fullscreen|shortcuts|controls|gameplay|auto-pause|units|rts-camera|picture|boxes)[^/]*\.ts$|(^|\/|-)(view|input|meshes|materials?|textures)\.ts$/;

test("nothing the rules are made of draws, listens or needs the page", () => {
    const start = join(import.meta.dir, "index.ts");
    /** each file reached, and the one it was first reached from */
    const from = new Map<string, string | null>([[start, null]]);
    const wrong: string[] = [];
    const name = (file: string) => relative(SRC, file).replaceAll("\\", "/");
    const way = (file: string): string => {
        const by = from.get(file);
        return by ? `${way(by)} > ${name(file)}` : name(file);
    };
    for (const [file] of from)
        for (const module of importsOf(file)) {
            // Of Shallot they use worlds and plugins, which are types to them.
            if (!module.startsWith(".")) {
                wrong.push(`${way(file)} > ${module}`);
                continue;
            }
            const next = fileOf(file, module);
            if (from.has(next)) continue;
            from.set(next, file);
            if (OUTSIDE.test(name(next))) wrong.push(way(next));
        }
    expect(wrong).toEqual([]);
    // Nor leaves anything to luck that isn't the map's own (./chance), but for which map it is.
    const lucky = [...from.keys()].filter((file) => readFileSync(file, "utf8").split("\n").some((line) => /\bMath\.random\b/.test(line) && !/\/\/|`|0xffffffff/.test(line)));
    expect(lucky.map(name)).toEqual([]);
    // It did go through them.
    expect(from.size).toBeGreaterThan(100);
});
