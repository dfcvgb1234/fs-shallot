import type { Plugin, World } from "@dylanebert/shallot";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildFarms, STRESS_LAND } from "../src/bench/farms";
import { MONTH, monthText } from "../src/economy/clock";
import { SimPlugin } from "../src/sim";
import { createSim, type Sim, type SimOptions } from "../src/sim/testing";

const HELP = `Plays the game without a picture, and prints how it goes.

  bun tools/sim.ts                            16 machines on their farms, for 3 months
  bun tools/sim.ts --machines 96 --months 12  a larger farm, for a year
  bun tools/sim.ts my-scenario.ts --log       your own farm, with what each machine sets out to do

  --machines <n>   machines of the farm that is built (16)
  --months <n>     how long it goes on (3)
  --seed <n>       which map (1234)
  --stride <s>     seconds of game time in a frame (10)
  --log            print each change of what a machine is doing
  --hash           print a hash of each part of the game at the end: two runs that went the same have the same
  --json           print the reports and times as JSON and nothing else

A scenario is a file that exports a function to set up the farm, and may export the \`options\` of its sim:

  export const options = { month: 6 };
  export default (sim) => {
      const field = sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]], { crop: "wheat" });
      ...
      sim.send({ type: "harvest", field: field.id });
  };

What a sim can do is in src/sim/testing.ts.`;

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
        machines: { type: "string", default: "16" },
        months: { type: "string", default: "3" },
        seed: { type: "string", default: "1234" },
        stride: { type: "string", default: "10" },
        log: { type: "boolean", default: false },
        hash: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
    },
});
if (values.help) {
    console.log(HELP);
    process.exit(0);
}
const number = (name: "machines" | "months" | "seed" | "stride") => {
    const n = Number(values[name]);
    if (!(n >= 0) || (n === 0 && name !== "seed")) {
        console.error(`--${name} takes a number above 0, not "${values[name]}"`);
        process.exit(2);
    }
    return n;
};
const [machines, months, seed, stride] = [number("machines"), number("months"), number("seed"), number("stride")];
const print = (...line: unknown[]) => values.json || console.log(...line);

/** Milliseconds each system of the rules has taken. */
const spent = new Map<string, number>();
const timed = new Set<Plugin>();
function time(plugin: Plugin): void {
    if (timed.has(plugin)) return;
    timed.add(plugin);
    plugin.dependencies?.forEach(time);
    for (const system of (plugin.systems ?? []) as { name?: string; update?: (world: World) => void }[]) {
        const { update } = system;
        if (!update) continue;
        const name = system.name ?? plugin.name;
        system.update = function (world) {
            const start = performance.now();
            update.call(this, world);
            spent.set(name, (spent.get(name) ?? 0) + performance.now() - start);
        };
    }
}
time(SimPlugin);

const scenario = positionals[0] ? ((await import(resolve(positionals[0]))) as { default: (sim: Sim) => void | Promise<void>; options?: SimOptions }) : null;
const sim = await createSim({ seed, ...(scenario ? scenario.options : { land: { ...STRESS_LAND, seed } }) });
if (scenario) await scenario.default(sim);
else buildFarms(sim.world, machines);

const doing = new Map(sim.vehicles.map((v) => [v.id, v.task]));
function log(): void {
    for (const { id, model, task } of sim.vehicles) {
        if (doing.get(id) === task) continue;
        doing.set(id, task);
        print(`    day ${String(1 + Math.floor((sim.report().month % 1) * 30)).padStart(2)}  ${model} ${id}: ${task ?? "home"}`);
    }
}

spent.clear();
const reports: (ReturnType<Sim["report"]> & { ms: number })[] = [];
const began = sim.report().month;
print("month              money   growing     busy        driven   real time");
for (let left = months; left > 1e-9; left--) {
    const start = performance.now();
    const part = Math.min(left, 1) * MONTH;
    if (values.log) for (let gone = 0; gone < part; gone += stride) (sim.run(Math.min(stride, part - gone), stride), log());
    else sim.run(part, stride);
    const report = { ...sim.report(), ms: Math.round(performance.now() - start) };
    reports.push(report);
    print(
        [
            monthText(report.month, began).padEnd(12),
            `€${Math.round(report.money).toLocaleString("en")}`.padStart(12),
            `${report.growing}/${report.fields}`.padStart(9),
            `${report.busy}/${report.machines}`.padStart(8),
            `${(report.driven / 1000).toFixed(1)} km`.padStart(13),
            `${report.ms} ms`.padStart(11),
        ].join(" "),
    );
}
const times = [...spent].sort(([, a], [, b]) => b - a);
const hash = values.hash ? sim.hash() : undefined;
if (values.json) console.log(JSON.stringify({ reports, times: Object.fromEntries(times), hash }));
else {
    const all = times.reduce((sum, [, ms]) => sum + ms, 0);
    console.log(`\nwhere the time went, of ${Math.round(all)} ms`);
    for (const [name, ms] of times.filter(([, ms]) => ms > all / 100)) console.log(`  ${name.padEnd(28)} ${String(Math.round(ms)).padStart(6)} ms  ${String(Math.round((ms / all) * 100)).padStart(3)}%`);
    if (hash) console.log("\n" + Object.entries(hash).map(([part, sum]) => `${part.padEnd(12)} ${sum}`).join("\n"));
}
sim.dispose();
