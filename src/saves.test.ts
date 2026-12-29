import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { connect } from "./protocol";
import { type Saved, tooMany } from "./saves";
import { beginFarm, fileName, freeName, nameOf, saveFarm, Saving, SavingPlugin } from "./saving";
import { inProcess } from "./sim/serve";
import type { About } from "./sim/save-file";

/** Which saves are kept, and what they are called. That they come back is checked in main-menu.e2e.ts and src/sim/save.test.ts. */

const MINUTE = 60_000;
const saved = (minute: number, { auto = true, farm = "a", farmName = "Farm 1", name = "", elapsed = minute } = {}): Saved =>
    ({ id: `${farm}${minute}`, auto, size: 1, about: { farm, farmName, name, savedAt: minute * MINUTE, elapsed, date: "1 May, year 1" } as About });
const ids = (saves: Saved[]) => saves.map(({ id }) => id);

test("the game keeps the last three it made of each farm, and none that is as good as the next", () => {
    expect(tooMany([5, 10, 15].map((m) => saved(m)), "a")).toEqual([]);
    expect(ids(tooMany([5, 10, 15, 20].map((m) => saved(m)), "a"))).toEqual(["a5"]);
    // Going to another tab and back a few times doesn't push out what was older.
    expect(ids(tooMany([10, 15, 20, 21].map((m) => saved(m)), "a"))).toEqual(["a20"]);
    // Nor does doing so while the game is paused.
    expect(ids(tooMany([saved(5), saved(10), saved(60), saved(120, { elapsed: 60 })], "a"))).toEqual(["a60"]);
    // What the player saved, and other farms, are left alone.
    const others = [saved(1, { auto: false }), saved(2, { farm: "b" }), saved(3, { farm: "b" })];
    expect(ids(tooMany([...others, ...[5, 10, 15, 20].map((m) => saved(m))], "a"))).toEqual(["a5"]);
    // Yesterday's goes as well in the end.
    expect(ids(tooMany([-1500, 10, 15, 20].map((m) => saved(m)), "a"))).toEqual(["a-1500"]);
});

test("farms and files get names that can be told apart", () => {
    expect(freeName([])).toBe("Farm 1");
    expect(freeName([saved(1), saved(2, { farmName: "Farm 3" })])).toBe("Farm 2");
    expect([nameOf(saved(1)), nameOf(saved(1, { name: "Before harvest", auto: false }))]).toEqual(["Saved by the game", "Before harvest"]);
    expect(fileName(saved(1, { farmName: "A/B: \"C\"" }).about)).toBe("A_B_ _C_ - automatic - 1 May, year 1.farm.json");
});

test("a farm that can't be saved says why, and the game tries again", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        connect(world, inProcess(world));
        const state = world.resource(Saving);
        const step = () => SavingPlugin.systems!.forEach((system) => system.update!(world));
        state.due = 0;
        step();
        expect(state.busy).toBeNull();
        beginFarm(world, " ");
        expect([state.farm.name, state.auto]).toEqual(["Farm 1", true]);
        state.due = 0;
        step();
        expect(state.busy).not.toBeNull();
        expect(await state.busy).toBe("The land is still being made");
        await Promise.resolve();
        expect([state.busy, state.failed, state.due > 0]).toEqual([null, "The land is still being made", true]);
        // Asked for by the player, it is theirs to read.
        state.failed = "";
        expect(await saveFarm(world, "Mine")).toBe("The land is still being made");
        expect(state.failed).toBe("");
    } finally {
        app.dispose();
    }
});
