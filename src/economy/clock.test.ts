import { expect, test } from "bun:test";
import { createApp } from "@dylanebert/shallot";
import { Clock, ClockPlugin, DRIVE_STEP, frameTime, realSpeed, shownTime, smoothCost, type Speed } from "./clock";

test("a frame passes as many steps of driving as there is time for, and never less than at normal speed", () => {
    const at = (speed: number, stepCost: number, budget = 8) => frameTime({ speed, stepCost, budget }, 1 / 60);
    // Time for all of it, or nothing known yet.
    expect(at(30, 0.5)).toBeCloseTo(0.5, 6);
    expect(at(30, 0)).toBeCloseTo(0.5, 6);
    expect(at(30, 50, Infinity)).toBeCloseTo(0.5, 6);
    // Time for three steps of 0.1 seconds.
    expect(at(30, 2.5)).toBeCloseTo(0.3, 6);
    expect(at(10, 2.5)).toBeCloseTo(1 / 6, 6);
    // At least one, and normal speed is kept whatever it costs.
    expect(at(30, 50)).toBeCloseTo(0.1, 6);
    expect(at(1, 50)).toBeCloseTo(1 / 60, 6);
    expect(frameTime({ speed: 1, stepCost: 500, budget: 8 }, 0.25)).toBe(0.25);
});

test("one dear frame hardly counts, and what stays dear does", () => {
    expect(smoothCost(0, 50)).toBe(50);
    expect(smoothCost(0.5, 200)).toBeCloseTo(0.6, 6);
    const after = (cost: number, latest: number, frames: number) => Array.from({ length: frames }).reduce<number>((known) => smoothCost(known, latest), cost);
    // A dear first frame is forgotten within 15 frames, and it takes less than a second to see that every step is dearer.
    expect(after(50, 0.2, 15)).toBeLessThan(0.5);
    expect(after(0.5, 4, 50)).toBeGreaterThan(3.5);
});

test("what doesn't fit makes the clock slower, isn't caught up, and shows as the real speed", async () => {
    const app = await createApp({ defaults: false, plugins: [ClockPlugin] });
    try {
        const { world } = app;
        const clock = world.resource(Clock);
        const run = (seconds: number) => {
            const from = clock.elapsed;
            for (let i = 0; i < seconds * 60; i++) world.step(1 / 60);
            return clock.elapsed - from;
        };
        const choose = (speed: Speed) => Object.assign(clock, { speed, paused: false });
        choose(30);
        expect(run(3)).toBeCloseTo(90, 3);
        expect(realSpeed(world)).toBe(30);

        // Three steps of the five.
        Object.assign(clock, { budget: 8, stepCost: 2.4 });
        expect(run(3)).toBeCloseTo(54, 3);
        expect(realSpeed(world)).toBe(18);
        clock.stepCost = 2.4 / 3;
        expect(run(3)).toBeCloseTo(90, 3);
        expect(realSpeed(world)).toBe(30);

        // Another speed starts afresh, normal speed is always kept, and time that is skipped isn't cut short.
        clock.stepCost = 40;
        run(3);
        expect(realSpeed(world)).toBe(6);
        choose(1);
        expect(realSpeed(world)).toBe(1);
        expect(run(3)).toBeCloseTo(3, 3);
        expect(realSpeed(world)).toBe(1);
        clock.skip = 50;
        expect(run(1)).toBeCloseTo(51, 3);
        clock.paused = true;
        expect(run(1)).toBe(0);
    } finally {
        app.dispose();
    }
});

test("time passes in whole ticks, and what is drawn goes on evenly between them", async () => {
    const app = await createApp({ defaults: false, plugins: [ClockPlugin] });
    try {
        const { world } = app;
        const clock = world.resource(Clock);
        const deltas: number[] = [];
        let shown = shownTime(world);
        for (let i = 0; i < 600; i++) {
            world.step(1 / 60);
            deltas.push(clock.delta);
            expect(clock.running).toBe(true);
            expect(shownTime(world) - shown).toBeCloseTo(1 / 60, 5);
            shown = shownTime(world);
        }
        expect(new Set(deltas)).toEqual(new Set([0, DRIVE_STEP]));
        expect(deltas.filter((delta) => delta > 0)).toHaveLength(100);
        expect(clock.elapsed).toBe(10);
        // The same at another frame rate, and for the same time at speed.
        for (let i = 0; i < 1000; i++) world.step(1 / 100);
        expect(clock.elapsed).toBe(20);
        clock.speed = 30;
        for (let i = 0; i < 60; i++) world.step(1 / 60);
        expect(clock.elapsed).toBe(50);
        expect(clock.delta).toBeCloseTo(0.5, 9);
        clock.speed = 1;
        world.step(1 / 60);
        clock.paused = true;
        const { rest } = clock;
        world.step(1 / 60);
        expect(clock).toMatchObject({ delta: 0, rest, running: false });
        clock.ahead = 0.2;
        world.step(1 / 60);
        expect(clock.delta).toBeCloseTo(0.2, 9);
        expect(clock.running).toBe(true);
    } finally {
        app.dispose();
    }
});
