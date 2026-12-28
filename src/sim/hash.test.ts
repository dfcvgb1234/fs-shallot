import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { bareMap, buildFarms, STRESS_LAND } from "../bench/farms";
import { Clock, MONTH } from "../economy/clock";
import { Money } from "../economy/money";
import { Fields, selectField } from "../fields";
import { DEFAULT_SETTINGS, regenerate } from "../terrain";
import { Vehicles } from "../vehicles";
import { hashSim } from "./hash";
import { SimPlugin } from ".";

/** A farm of 16 machines after some seconds of game time: `skip` more in each frame than it takes. */
async function farm<T>(seconds: number, look: (world: World) => T, { fps = 60, skip = 0, seed = 1234 } = {}): Promise<T> {
    const app = await createApp({ defaults: false, plugins: [SimPlugin] });
    try {
        const { world } = app;
        bareMap(world);
        regenerate(world, { ...DEFAULT_SETTINGS, ...STRESS_LAND, seed });
        world.step(1 / fps);
        buildFarms(world, 16);
        const clock = world.resource(Clock);
        clock.rest = 0;
        const end = clock.elapsed + seconds;
        while (clock.elapsed < end) {
            clock.skip = skip;
            world.step(1 / fps);
        }
        return look(world);
    } finally {
        app.dispose();
    }
}

test("the same farm goes the same way twice, to the last bit", async () => {
    const [one, two] = [await farm(3 * MONTH, hashSim, { skip: 30 }), await farm(3 * MONTH, hashSim, { skip: 30 })];
    expect(two).toEqual(one);
    const other = await farm(1, hashSim, { seed: 1235 });
    const same = await farm(1, hashSim);
    for (const part of ["chance", "terrain"] as const) expect(other[part]).not.toBe(same[part]);
}, 60_000);

test("how fast it is drawn makes no difference at normal speed", async () => {
    const [slow, fast] = [await farm(120, hashSim, { fps: 30 }), await farm(120, hashSim, { fps: 144 })];
    expect(fast).toEqual(slow);
}, 60_000);

test("a hash tells the part that differs, and leaves out what is only looked at", async () => {
    await farm(1, (world) => {
        const before = hashSim(world);
        const differing = () => {
            const now = hashSim(world);
            return Object.keys(now).filter((part) => now[part as keyof typeof now] !== before[part as keyof typeof now]);
        };
        selectField(world, world.resource(Fields).list[0]!.id);
        expect(differing()).toEqual([]);
        world.resource(Money).balance += 0.01;
        expect(differing()).toEqual(["money"]);
        world.resource(Vehicles).list.at(-1)!.odometer += 1e-9;
        expect(differing()).toEqual(["money", "vehicles"]);
    });
}, 30_000);
