import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { AutoPausePlugin } from "./auto-pause";
import { Clock } from "./economy/clock";
import { Loans } from "./economy/loans";
import { applyGameplay, currentGameplay, GAMEPLAY } from "./gameplay";
import { openPlan } from "./open-plan";
import { readChoices } from "./preferences";
import { connect, send } from "./protocol";
import { inProcess } from "./sim/serve";
import { formatArea, inUnits, perLand } from "./units";

async function withWorld(check: (world: World, frame: () => Promise<void>) => unknown) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        connect(world, inProcess(world));
        await check(world, async () => {
            for (const system of AutoPausePlugin.systems!) system.update!(world);
            // What it sent is answered.
            await Bun.sleep(0);
        });
    } finally {
        app.dispose();
    }
}

test("time stops while the plan is open, and goes on when it closes, unless the player took it in hand", () =>
    withWorld(async (world, frame) => {
        const clock = world.resource(Clock);
        const plan = async (open: boolean) => {
            await openPlan(world, open);
            await frame();
            return clock.paused;
        };
        await frame();
        expect([await plan(true), await plan(false)]).toEqual([false, false]);

        applyGameplay(world, { pauseForPlan: true });
        expect([await plan(true), await plan(false)]).toEqual([true, false]);

        // Started and stopped again by the player, it stays as they left it.
        await plan(true);
        await send(world, { type: "pause" });
        await frame();
        expect(clock.paused).toBe(false);
        await send(world, { type: "pause" });
        await frame();
        expect(await plan(false)).toBe(true);

        // It was stopped before.
        expect([await plan(true), await plan(false)]).toEqual([true, true]);
    }));

test("time stops for news of the bank once, and only for what comes after that was chosen", () =>
    withWorld(async (world, frame) => {
        const clock = world.resource(Clock);
        const news = async (text: string) => {
            world.resource(Loans).news = text;
            await frame();
            await frame();
            return clock.paused;
        };
        expect(await news("One")).toBe(false);
        applyGameplay(world, { pauseForBank: true });
        await frame();
        expect(await news("One")).toBe(false);
        expect(await news("Two")).toBe(true);
        await send(world, { type: "pause", on: false });
        expect([await news("Two"), await news(""), await news("Two")]).toEqual([false, false, true]);
    }));

test("land is in hectares or acres, small areas in square meters either way", () =>
    withWorld((world) => {
        const all = () => [formatArea(world, 12_400), formatArea(world, 830), perLand(world, 0.74), inUnits(world, "Harvest 8.2 ha of wheat, 100 ha at most, at Hamlet 3 harvest")];
        expect(all()).toEqual(["1.24 ha", "830 m²", "7,400 L/ha", "Harvest 8.2 ha of wheat, 100 ha at most, at Hamlet 3 harvest"]);
        applyGameplay(world, { landUnit: "ac" });
        expect(all()).toEqual(["3.06 ac", "830 m²", "2,990 L/ac", "Harvest 20.3 ac of wheat, 247 ac at most, at Hamlet 3 harvest"]);
    }));

test("the player's choices come back as they were stored", () =>
    withWorld((world) => {
        const chosen = { pauseForPlan: true, pauseForAuction: true, pauseForBank: false, landUnit: "ac" as const };
        applyGameplay(world, readChoices(GAMEPLAY, JSON.stringify(chosen)));
        expect(currentGameplay(world)).toEqual(chosen);
        expect(readChoices(GAMEPLAY, '{"pauseForPlan":1,"landUnit":"mi"}')).toEqual({});
    }));
