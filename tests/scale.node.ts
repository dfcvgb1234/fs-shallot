import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { DiagnosticsStore, type World } from "@dylanebert/shallot";
import { ProfilePlugin } from "@dylanebert/shallot/extras";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { buildFarms, STRESS_LAND } from "../src/bench/farms";
import { Clock, type Speed } from "../src/economy/clock";
import { GamePlugin } from "../src/game";
import { DEFAULT_SETTINGS, regenerate } from "../src/terrain";
import { Vehicles } from "../src/vehicles";
import { rulesOf } from "../src/protocol/local";

// How long the game's own work takes a frame with many machines, without drawing.
// Run by path: `bun test ./tests/scale.node.ts`. SCALE_MACHINES=50,200,500 says how many, SCALE_FRAMES for how long,
// and the slowest systems are printed. The times depend on the machine: compare them with others from the same one.
setDefaultTimeout(TIMEOUT.node * 30);
const sizes = (process.env.SCALE_MACHINES ?? "200").split(",").map(Number);
const frames = Number(process.env.SCALE_FRAMES ?? 120);
const apps: { dispose(): void }[] = [];
afterAll(() => {
    for (const app of apps) app.dispose();
});

for (const size of sizes)
    test(`${size} machines`, async () => {
        const app = await openGpuApp({ plugins: [GamePlugin, ProfilePlugin] });
        const rules = rulesOf(app.world);
        apps.push(app);
        const { world } = app;
        regenerate(rules, { ...DEFAULT_SETTINGS, ...STRESS_LAND });
        world.step(1 / 60);
        const built = buildFarms(rules, size);
        expect(built.machines).toBeGreaterThan(size * 0.9);
        const clock = rules.resource(Clock);
        // Let them get to work first.
        for (let i = 0; i < 60; i++) {
            clock.skip = 1;
            world.step(1 / 60);
        }
        const store = world.resource(DiagnosticsStore);
        for (const speed of [1, 30] as Speed[]) {
            clock.speed = speed;
            const times: number[] = [];
            const sums = new Map<string, number>();
            for (let i = 0; i < frames; i++) {
                const from = performance.now();
                world.step(1 / 60);
                times.push(performance.now() - from);
                for (const d of store.iter()) {
                    const name = d.path.path;
                    if (name.endsWith("/elapsed_cpu")) sums.set(name, (sums.get(name) ?? 0) + (d.value() ?? 0));
                }
                if (i % 30 === 29) await app.world.gpu.device.queue.onSubmittedWorkDone();
            }
            times.sort((a, b) => a - b);
            const mean = times.reduce((a, b) => a + b, 0) / frames;
            const out = rules.resource(Vehicles).list.filter((v) => v.moving).length;
            console.info(`${built.machines} machines, ${built.fields} fields, ${speed}x: mean ${mean.toFixed(2)} ms, median ${times[frames >> 1]!.toFixed(2)}, worst ${times.at(-1)!.toFixed(2)}; ${out} driving`);
            const slow = [...sums].map(([name, sum]) => [decodeURIComponent(name.slice(7, -12)), sum / frames] as const).sort((a, b) => b[1] - a[1]);
            console.info(slow.filter(([, ms]) => ms > 0.05).slice(0, 16).map(([name, ms]) => `  ${ms.toFixed(2).padStart(7)} ${name}`).join("\n"));
            expect(out).toBeGreaterThan(0);
        }
    });
