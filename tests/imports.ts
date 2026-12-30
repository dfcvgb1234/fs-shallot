import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

/** Which files of the game a file is made of, for the checks of what the rules may be. */

export const SRC = join(import.meta.dir, "..", "src");

export function fileOf(from: string, module: string): string {
    const path = join(dirname(from), module);
    const file = [`${path}.ts`, join(path, "index.ts"), path].find((p) => existsSync(p) && statSync(p).isFile());
    if (!file) throw new Error(`${relative(SRC, from)} imports ${module}, which is not there`);
    return file;
}

/** The modules a file imports or re-exports for more than their types. */
export function importsOf(file: string): string[] {
    const code = readFileSync(file, "utf8");
    return [...code.matchAll(/^(?:import|export)\s+(?:(type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+)?"([^"]+)";/gm)]
        .filter(([, type, names]) => {
            if (type) return false;
            const listed = /\{([^}]*)\}/.exec(names ?? "")?.[1];
            return !listed || listed.split(",").some((name) => name.trim() && !name.trim().startsWith("type "));
        })
        .map(([, , , module]) => module!);
}

/** All files that one is made of, itself first. */
export function filesOf(start: string): Set<string> {
    const files = new Set([start]);
    for (const file of files) for (const module of importsOf(file)) if (module.startsWith(".")) files.add(fileOf(file, module));
    return files;
}
