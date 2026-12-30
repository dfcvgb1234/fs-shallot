import { createApp, type World } from "@dylanebert/shallot";
import { afterEach, expect, test } from "bun:test";
import { Clock } from "../economy/clock";
import { Vehicles } from "../vehicles";
import { differences } from "../../tests/differences";
import { ask, connect, latest, look, send } from ".";
import { Copy } from "./copy";
import { Host, type HostStart } from "./host";
import { Remote } from "./remote";

/** The rules on a real thread of their own, and the page's side of it without a picture. */

/** Without a limit on the time a step takes, or a busy machine would have the farm go slower than it is asked to. */
const START: HostStart = { countryside: false, farm: 16, budget: Infinity };
let remote: Remote | null = null;
let page: Awaited<ReturnType<typeof createApp>> | null = null;
let host: Host | null = null;
afterEach(() => {
    remote?.dispose();
    host?.dispose();
    page?.dispose();
    remote = host = page = null;
});

async function start() {
    [remote, page] = await Promise.all([Remote.start(START), createApp({ defaults: false, plugins: [] })]);
    const { world } = page;
    const copy = new Copy(world);
    connect(world, remote);
    remote.update(world, copy);
    /** A frame of the page, with the rules done before the next. */
    const frame = async (seconds: number) => {
        remote!.step(seconds, false);
        // Answered in turn, so after the step.
        await ask(world, "topBar");
        remote!.update(world, copy);
    };
    return { world, frame, copy };
}

test("a farm on another thread goes as it does on this one, and the page has a copy of it", async () => {
    const { world, frame } = await start();
    host = await Host.start(START);
    const order = async (to: World | null) => {
        const command = { type: "speed", speed: 30 } as const;
        if (to) send(to, command);
        else host!.world.resource(Clock).speed = 30;
    };
    await order(world);
    await order(null);
    for (let i = 0; i < 40; i++) {
        host.world.step(0.05);
        await frame(0.05);
    }
    expect(world.resource(Clock).elapsed).toBeGreaterThan(50);
    expect(world.resource(Vehicles).list).toHaveLength(16);
    expect(world.resource(Vehicles).list.some((v) => v.task)).toBe(true);
    // How long a step takes is another each time.
    host.world.resource(Clock).stepCost = world.resource(Clock).stepCost;
    host.changes();
    expect(differences(host.world, world)).toEqual([]);
}, 60_000);

test("what a panel shows comes a frame later, and an answer brings it along", async () => {
    const { world, frame } = await start();
    // What much depends on is there from the start.
    expect(look(world, "topBar")).toMatchObject({ paused: false, speed: 1 });
    expect(look(world, "map")!.choice.size).toBeGreaterThan(0);
    expect(look(world, "machines")).toBeUndefined();
    await frame(0.1);
    const machines = look(world, "machines")!;
    expect(machines).toHaveLength(16);
    expect(look(world, "machine", { id: 99_999 })).toBeUndefined();

    // An order is done once the page's copy has what it changed; what panels show is there before.
    let done = false;
    const answer = send(world, { type: "pause", on: true }).then((problem) => ((done = true), problem));
    await ask(world, "topBar");
    expect([look(world, "topBar")!.paused, world.resource(Clock).paused, done]).toEqual([true, false, false]);
    await frame(0.1);
    expect(await answer).toBeNull();
    expect(world.resource(Clock).paused).toBe(true);
    expect(await ask(world, "machine", { id: machines[0]!.id })).toMatchObject({ id: machines[0]!.id });
    await frame(0.1);
    expect(look(world, "machine", { id: 99_999 })).toBeNull();

    // What is large comes once, and stays the same object until there is another.
    latest(world, "bounds");
    await frame(0.1);
    const bounds = latest(world, "bounds")!;
    expect(bounds.buildings.length).toBeGreaterThan(5);
    await frame(0.1);
    expect(latest(world, "bounds")).toBe(bounds);
}, 60_000);

test("time adds up while the rules are at work, and what can't be done says so", async () => {
    const { world, copy, frame } = await start();
    // The farm is built in the first step, and sets the date.
    await frame(0);
    const { elapsed, rest: before } = world.resource(Clock);
    // The engine lets at most a fifteenth of a second count for a step.
    for (let i = 0; i < 5; i++) remote!.step(0.01, false);
    await ask(world, "topBar");
    remote!.update(world, copy);
    remote!.step(0.01, false);
    await ask(world, "topBar");
    remote!.update(world, copy);
    const { elapsed: now, rest } = world.resource(Clock);
    expect(now + rest - elapsed - before).toBeCloseTo(0.06, 5);
    // One that fails doesn't stop the rest.
    const wrong = send(world, { type: "nonsense" } as never).then(() => "done", () => "failed");
    const right = send(world, { type: "speed", speed: 3 });
    await frame(0);
    expect([await wrong, await right]).toEqual(["failed", null]);
}, 60_000);

test("rules that can't start say so", async () => {
    const nonsense = { countryside: false, choice: { size: 1024n as unknown as number } };
    await expect(Remote.start(nonsense)).rejects.toThrow();
});

test("the page knows whether it has been answered", async () => {
    const { world, frame } = await start();
    expect(remote!.unanswered).toBe(false);
    expect(look(world, "bank")).toBeUndefined();
    expect(remote!.unanswered).toBe(true);
    await frame(1 / 60);
    expect(look(world, "bank")).toBeDefined();
    expect(remote!.unanswered).toBe(false);
    const { answers } = remote!;
    expect(answers).toBeGreaterThan(0);
    // An order is answered once the page's copy has what it did.
    const done = send(world, { type: "speed", speed: 3 });
    await ask(world, "topBar");
    expect(remote!.unanswered).toBe(true);
    await frame(1 / 60);
    await done;
    expect(remote!.unanswered).toBe(false);
    // The panels go by this to show it at once: that of `ask`, and of the order itself.
    expect(remote!.answers).toBeGreaterThanOrEqual(answers + 2);
});

test("the rules keep up with a brush, so that the plan shows at once what is done after it", async () => {
    const { world, copy, frame } = await start();
    await frame(0);
    await Promise.all([send(world, { type: "openPlan", open: true }), frame(0)]);
    // The page as it draws, which doesn't wait for the rules.
    const draw = async () => {
        remote!.update(world, copy);
        remote!.step(1 / 60, false);
        look(world, "plan");
        latest(world, "planMap");
        latest(world, "earthworks");
        await Bun.sleep(5);
    };
    // What is asked for with the version seen last can come a message after the answer: the ask for a new version may cross the order.
    const drawUntil = async (there: () => boolean) => {
        const from = performance.now();
        while (!there() && performance.now() - from < 1500) await draw();
    };
    for (let i = 0; i < 150; i++) {
        send(world, { type: "shapeGround", tool: "raise", at: [i / 10 - 1500, 1500], brush: { radius: 120, strength: 0.5 }, lower: false, seconds: 1 / 60 });
        await draw();
    }
    const released = performance.now();
    let problem: string | null | undefined;
    send(world, { type: "endShaping" });
    send(world, { type: "build", drawn: { kind: "structure", structure: "silo", position: [1500, 1500], heading: 0 } }).then((answer) => (problem = answer));
    while (problem === undefined) await draw();
    // It is a few hundredths of a second, and was many seconds when each touch of the brush had all panels worked out.
    expect(performance.now() - released).toBeLessThan(1500);
    expect(problem).toBeNull();
    expect(look(world, "plan")!.jobs.map(({ label }) => label)).toEqual(["Earthworks", "Grain silo"]);
    await drawUntil(() => latest(world, "planMap")!.outlines.length > 0 && latest(world, "earthworks")!.volume > 0);
    expect(latest(world, "planMap")!.outlines).toHaveLength(1);
    expect(latest(world, "earthworks")!.volume).toBeGreaterThan(0);
    send(world, { type: "discardPlan" }).then((answer) => (problem = answer));
    problem = undefined;
    while (problem === undefined) await draw();
    expect(look(world, "plan")!.empty).toBe(true);
    await drawUntil(() => latest(world, "planMap")!.outlines.length === 0);
    expect(latest(world, "planMap")!.outlines).toEqual([]);
}, 60_000);

test("a farm is saved on the other thread and goes on there, and one that can't be opened says why", async () => {
    const { world, frame } = await start();
    for (let i = 0; i < 20; i++) await frame(0.05);
    const { problem, save, about } = (await ask(world, "save"))!;
    expect(problem).toBeNull();
    expect(about).toMatchObject({ machines: 16, date: "1 July, year 1" });
    remote!.dispose();

    remote = await Remote.start({ save: save!, budget: Infinity });
    host = await Host.start({ save: save!, budget: Infinity });
    page!.dispose();
    page = await createApp({ defaults: false, plugins: [] });
    const copy = new Copy(page.world);
    connect(page.world, remote);
    remote.update(page.world, copy);
    expect(page.world.resource(Clock).elapsed).toBe(about!.elapsed);
    for (let i = 0; i < 20; i++) {
        host.world.step(0.05);
        remote.step(0.05, false);
        await ask(page.world, "topBar");
        remote.update(page.world, copy);
    }
    page.world.resource(Clock).stepCost = host.world.resource(Clock).stepCost;
    host.changes();
    expect(differences(host.world, page.world)).toEqual([]);

    const broken = { ...save!, parts: { ...save!.parts, Vehicles: save!.parts.Vehicles!.replace('"$is":"', '"$is":"No ') } };
    expect(Remote.start({ save: broken })).rejects.toThrow("in this version of the game");
}, 60_000);
