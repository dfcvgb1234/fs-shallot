import { expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

/**
 * The page and the picture are to reach the rules through this folder alone, so that those can run on another thread.
 * They may use what the rules keep in tables and what works out something from plain data, but not hand over the
 * `world` to them, nor open a resource of theirs. These still do. Take a file off the list once it no longer does, and
 * add none.
 */
const STILL_TO_DO: string[] = [
    "animals/outside.ts",
    "animals/view.ts",
    "app.ts",
    "areas/input.ts",
    "areas/view.ts",
    "bales/view.ts",
    "barriers/input.ts",
    "barriers/view.ts",
    "build.ts",
    "console/commands.ts",
    "console/debug.ts",
    "countryside/input.ts",
    "countryside/land-view.ts",
    "dock.ts",
    "fields/crops.ts",
    "fields/irrigation-view.ts",
    "fields/treatment-view.ts",
    "fields/view.ts",
    "game.ts",
    "haul/view.ts",
    "loan-desk.ts",
    "main-menu.ts",
    "map-debug/index.ts",
    "new-game.ts",
    "overlays/index.ts",
    "path-debug/index.ts",
    "planning/view.ts",
    "removal.ts",
    "roads/view.ts",
    "rts-camera.ts",
    "seasons.ts",
    "settings.ts",
    "shop.ts",
    "sound/engines.ts",
    "sound/rain.ts",
    "terrain/textures.ts",
    "ui-animals.ts",
    "ui-auction.ts",
    "ui-build.ts",
    "ui-contracts.ts",
    "ui-decor.ts",
    "ui-dock.ts",
    "ui-fields.ts",
    "ui-grass.ts",
    "ui-land.ts",
    "ui-loan.ts",
    "ui-machines.ts",
    "ui-overlays.ts",
    "ui-plan.ts",
    "ui-production.ts",
    "ui-rotations.ts",
    "ui-settings.ts",
    "ui-shop.ts",
    "ui-structures.ts",
    "ui-water.ts",
    "ui-weather.ts",
    "ui.ts",
    "vegetation/planted-view.ts",
    "vegetation/view.ts",
    "view/between.ts",
    "view/ground.ts",
    "view/structures.ts",
    "view/vehicles.ts",
    "weather/look.ts",
];

const SRC = join(import.meta.dir, "..");
const name = (file: string) => relative(SRC, file).replaceAll("\\", "/");

/** Each value a file imports from our own files, by the name it has here, and the file it is from. */
function importsOf(file: string): { names: string[]; from: string }[] {
    const code = readFileSync(file, "utf8");
    return [...code.matchAll(/^(?:import|export)\s+(?:(type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+)?"(\.[^"]+)";/gm)]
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

test("the page and the picture leave the rules to the protocol, but for what is still to do", () => {
    const rules = madeOf("sim/index.ts", "sim/serve.ts");
    const reaching = [...madeOf("app.ts", "ui.ts")]
        .filter((file) => !rules.has(file) && !name(file).startsWith("bench/"))
        .filter((file) => {
            const code = readFileSync(file, "utf8");
            const theirs = importsOf(file).filter(({ from }) => rules.has(from)).flatMap(({ names }) => names);
            return theirs.some((n) => new RegExp(`\\b${n}\\(\\s*world\\b|resource\\(${n}\\)`).test(code));
        })
        .map(name)
        .sort();
    expect(reaching).toEqual(STILL_TO_DO);
});
