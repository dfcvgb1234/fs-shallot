import { parseArgs } from "node:util";
import { MONTH } from "../src/economy/clock";
import { Host } from "../src/protocol/host";
import { type Contents, contentsOf, formatProblem, fromFile } from "../src/sim/save-file";
import { Sim } from "../src/sim/testing";

const HELP = `Shows what is in a saved farm, also when the file is damaged or from another version of the game.

  bun tools/save.ts farm.json                   what farm it is, what is in it, and what is damaged
  bun tools/save.ts farm.json --part Fields     one part of the game in full
  bun tools/save.ts farm.json --part Fields.list.0.growth   something in it
  bun tools/save.ts farm.json --diff other.json what differs between two saves, with --part in a part alone
  bun tools/save.ts farm.json --run 1           go on with it for so many months without a picture, and report

  --part <name>    a part, as the first form lists them, and from there the keys to follow
  --diff <file>    the farm to compare it with: the first is what was, the second what is
  --run <months>   how long to go on with it; it has to be whole, and of this version of the game
  --hash           with --run: a hash of each part of the game at the end
  --all            print all differences, and not only the first 40

How a part is written is told in src/sim/save.ts, and what each is in src/sim/saved.ts.`;
const FIRST = 40;

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        part: { type: "string" },
        diff: { type: "string" },
        run: { type: "string" },
        hash: { type: "boolean", default: false },
        all: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
    },
});
const stop = (why: string): never => {
    console.error(why);
    process.exit(2);
};
if (values.help || positionals.length !== 1) {
    console.log(HELP);
    process.exit(values.help ? 0 : 2);
}
const read = async (path: string) => {
    const file = Bun.file(path);
    if (!(await file.exists())) stop(`there is no ${path}`);
    return file.text();
};
const text = await read(positionals[0]!);
const contents = contentsOf(text);

const kb = (data: string) => `${(data.length / 1000).toFixed(1)} kB`.padStart(11);

/** What a path such as `Fields.list.0` leads to. */
function at({ parts, damaged }: Contents, path: string): unknown {
    const [name, ...keys] = path.split(".");
    const data = parts[name!];
    if (data === undefined) {
        // As it stands there, for whoever wants to see what is left of it.
        if (damaged[name!] !== undefined) return console.warn(`${name} is damaged, and shown as it is`), damaged[name!];
        return stop(`there is no ${name} in it. There is ${Object.keys(parts).join(", ")}`);
    }
    return keys.reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], JSON.parse(data));
}

/** How a value is found again in the other save: a field or machine by its number, as others may have come or gone before it. */
const named = (list: unknown[]): Map<string, unknown> | null => {
    const ids = list.map((item) => (item as { id?: unknown; $id?: unknown } | null)?.$id ?? (item as { id?: unknown } | null)?.id);
    return list.length && ids.every((id) => id !== undefined) && new Set(ids).size === ids.length ? new Map(list.map((item, i) => [`[${typeof ids[i] === "number" ? `#${ids[i]}` : ids[i]}]`, item])) : null;
};
const short = (value: unknown) => {
    const said = value === undefined ? "nothing" : JSON.stringify(value);
    return said.length > 100 ? `${said.slice(0, 100)}…` : said;
};
function differences(a: unknown, b: unknown, path: string, out: string[]): string[] {
    if (JSON.stringify(a) === JSON.stringify(b)) return out;
    if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return out.push(`${path}: ${short(a)} → ${short(b)}`), out;
    const [before, after] = [a, b].map((value) => (Array.isArray(value) ? (named(value) ?? new Map(value.map((item, i) => [`[${i}]`, item]))) : new Map(Object.entries(value).map(([key, item]) => [`.${key}`, item]))));
    for (const key of new Set([...before!.keys(), ...after!.keys()])) differences(before!.get(key), after!.get(key), `${path}${key}`, out);
    return out;
}

function summary({ about, parts, ground, damaged, missing }: Contents): void {
    if (about) {
        const { farmName, name, savedAt, date, money, fields, machines, buildings, seed, size, format, view } = about;
        console.log(`${farmName}, ${name || "saved by the game"}, on ${new Date(savedAt).toISOString()}`);
        console.log(`${date}, €${Math.round(money).toLocaleString("en")}, ${fields} fields, ${machines} machines, ${buildings} buildings`);
        console.log(`map ${seed.toString(16).padStart(8, "0")}, ${size / 1024} km${view ? `, looking at ${Math.round(view.x)}, ${Math.round(view.z)}` : ""}`);
        console.log(formatProblem(about) ?? `format ${format}, as this version of the game has it`);
    } else console.log("It doesn't say which farm it is.");
    const size = new Map(Object.entries({ ...parts, ...ground }) as [string, string][]);
    console.log(`\n${[...size].map(([name, data]) => `${kb(data)}  ${name}${name in ground ? " (of the ground, packed)" : ""}`).join("\n")}`);
    for (const [name, data] of Object.entries(damaged)) console.log(`${kb(data!)}  ${name} IS DAMAGED`);
    if (missing.length) console.log(`\nMISSING: ${missing.join(", ")}`);
    if (!Object.keys(damaged).length && !missing.length) console.log("\nIt is whole.");
}

if (values.diff !== undefined) {
    const other = contentsOf(await read(values.diff));
    const all: string[] = [];
    if (values.part) differences(at(contents, values.part), at(other, values.part), values.part, all);
    else {
        for (const name of new Set([...Object.keys(contents.parts), ...Object.keys(other.parts)])) {
            const [a, b] = [contents, other].map(({ parts }) => (parts[name] === undefined ? undefined : JSON.parse(parts[name])));
            differences(a, b, name, all);
        }
        for (const name of new Set([...Object.keys(contents.ground), ...Object.keys(other.ground)])) if (contents.ground[name] !== other.ground[name]) all.push(`${name} of the ground is another`);
    }
    console.log((values.all ? all : all.slice(0, FIRST)).join("\n") || "They are the same.");
    if (!values.all && all.length > FIRST) console.log(`… and ${all.length - FIRST} more: see them with --all, or in one part with --part`);
} else if (values.run !== undefined) {
    const months = Number(values.run);
    if (!(months >= 0)) stop(`--run takes a number of months, not "${values.run}"`);
    const { save } = await fromFile(text).catch((error: Error) => stop(error.message));
    const host = await Host.start({ save, budget: Infinity });
    const sim = new Sim(host.world, () => host.dispose());
    console.log("before", sim.report());
    sim.run(months * MONTH);
    console.log("after", sim.report());
    if (values.hash) console.log(sim.hash());
    sim.dispose();
} else if (values.part !== undefined) {
    const found = at(contents, values.part);
    console.log(typeof found === "string" ? found : JSON.stringify(found, null, 2));
} else summary(contents);
