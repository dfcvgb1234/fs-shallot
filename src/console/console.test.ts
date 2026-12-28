import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { DepthOfField } from "../depth-of-field";
import { Land } from "../countryside/land";
import { Clock, MONTH, today } from "../economy/clock";
import { Loans } from "../economy/loans";
import { Money } from "../economy/money";
import { createField, Fields, plant, sowing } from "../fields";
import { FrameStats } from "../frame-stats";
import { MapDebug } from "../map-debug";
import { PathDebug } from "../path-debug";
import { pick } from "../selection";
import { Planning } from "../planning";
import { GrainMill } from "../production";
import { RtsCamera } from "../rts-camera";
import { HayShelter, Silo, Structures } from "../structures";
import { Terrain } from "../terrain";
import { CombineHarvester, Vehicles } from "../vehicles";
import { complete, Console, execute, MOST_LINES } from ".";
import { registerCommands } from "./commands";
import { connect } from "../protocol";
import { inProcess } from "../sim/serve";

async function withConsole(check: (world: World, run: (line: string) => Promise<string>) => Promise<void>) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        connect(app.world, inProcess(app.world));
        registerCommands(app.world);
        const { lines } = app.world.resource(Console);
        await check(app.world, async (line) => {
            await execute(app.world, line);
            const last = lines[lines.length - 1];
            return last ? `${last.kind}: ${last.text}` : "";
        });
    } finally {
        app.dispose();
    }
}

test("on/off commands set what is said, and flip when nothing is", () =>
    withConsole(async (world, run) => {
        for (const [name, read] of [
            ["paths", () => world.resource(PathDebug).enabled],
            ["roads", () => world.resource(MapDebug).roads],
            ["bounds", () => world.resource(MapDebug).bounds],
            ["dof", () => world.resource(DepthOfField).enabled],
            ["fps", () => world.resource(FrameStats).shown],
            ["pause", () => world.resource(Clock).paused],
        ] as const) {
            await run(`${name} on`);
            expect(read()).toBe(true);
            await run(`  ${name.toUpperCase()}   OFF `);
            expect(read()).toBe(false);
            expect(await run(name)).toEndWith(": on");
            expect(read()).toBe(true);
            expect(await run(`${name} maybe`)).toBe(`error: Say on or off. Usage: ${name} [on|off]`);
            expect(read()).toBe(true);
        }
    }));

test("money and speed change by what is given, and not by nonsense", () =>
    withConsole(async (world, run) => {
        const money = world.resource(Money);
        const clock = world.resource(Clock);
        money.balance = 1000;
        expect(await run("money 500")).toBe("output: Balance: €1,500");
        await run("money -200");
        expect(money.balance).toBe(1300);
        for (const bad of ["money", "money lots", "money 1.5", "money 1 2"]) expect(await run(bad)).toStartWith("error:");
        expect(money.balance).toBe(1300);
        await run("money -99999");
        expect(money.balance).toBe(0);
        // Below zero, adding adds just that, and there is nothing to take away.
        money.balance = -1000;
        await run("money 300");
        await run("money -500");
        expect(money.balance).toBe(-700);

        expect(await run("score 500")).toBe("output: Credit score: 500");
        expect(world.resource(Loans).score).toBe(500);
        for (const bad of ["score", "score 299", "score 851", "score good"]) expect(await run(bad)).toStartWith("error:");

        clock.paused = true;
        await run("speed 10");
        expect([clock.speed, clock.paused]).toEqual([10, false]);
        for (const bad of ["speed", "speed 7", "speed 3 3"]) expect(await run(bad)).toStartWith("error:");
        expect(clock.speed).toBe(10);
    }));

test("newmap takes a seed as the panel shows it, and leaves a plan alone", () =>
    withConsole(async (world, run) => {
        const { settings } = world.resource(Terrain);
        expect(await run("newmap 00ff")).toBe("output: Building map 000000ff");
        expect(settings.seed).toBe(0xff);
        expect(await run("newmap xyz")).toStartWith("error:");
        expect(await run("newmap 123456789")).toStartWith("error:");
        world.resource(Planning).active = true;
        expect(await run("newmap 1")).toContain("Leave the plan first");
        expect(settings.seed).toBe(0xff);
        world.resource(Planning).active = false;
        await run("newmap");
        expect(settings.seed).not.toBe(0xff);
    }));

test("help lists every command, clear empties, and unknown names are told", () =>
    withConsole(async (world, run) => {
        const { lines, commands, history } = world.resource(Console);
        await run("help");
        for (const name of commands.keys()) expect(lines.some((line) => line.text.startsWith(name))).toBe(true);
        expect(await run("help speed")).toContain("speed <1|3|10|30>");
        expect(await run("fly")).toBe('error: Unknown command "fly". Type help for a list.');
        expect(await run("clear")).toBe("");
        await run("   ");
        expect(lines).toHaveLength(0);
        expect(history).toEqual(["help", "help speed", "fly", "clear"]);
        expect(complete(world, "p")).toEqual(["paths", "pause"]);
        expect(complete(world, "MO")).toEqual(["money"]);
        for (let i = 0; i < MOST_LINES; i++) await run("speed 1");
        expect(lines).toHaveLength(MOST_LINES);
    }));

test("skip and step hand the clock time to go through", () =>
    withConsole(async (world, run) => {
        const clock = world.resource(Clock);
        expect(await run("skip 2")).toBe("output: Going ahead to 1 April, year 1");
        expect(clock.ahead).toBe(2 * MONTH);
        expect(clock.paused).toBe(false);
        for (const bad of ["skip", "skip 0", "skip -1", "skip 25", "skip soon", "step 0", "step 1.5", "step 601"]) expect(await run(bad)).toStartWith("error:");
        expect(clock.ahead).toBe(2 * MONTH);
        clock.ahead = 0;
        await run("step");
        expect(clock.ahead).toBeCloseTo(0.1);
        await run("step 9");
        expect(clock.ahead).toBeCloseTo(1);
        expect(clock.paused).toBe(true);
    }));

test("contracts makes offers of what neighbours want done, and there are none in the sandbox", () =>
    withConsole(async (world, run) => {
        expect(await run("contracts")).toBe("output: There are no contracts here");
        world.resource(Land).enforced = true;
        expect(await run("contracts")).toBe("output: Nobody has any other work now");
        const field = createField(world, [[0, 0], [200, 0], [200, 200], [0, 200]], { id: 4000, owner: 1 });
        plant(world, field.id, "wheat", sowing("wheat", today(world) - 4, 1));
        expect(await run("contracts")).toBe("output: 1 new offer: Fertilize 4.0 ha of wheat");
        expect(await run("contracts now")).toStartWith("error:");
    }));

test("ripen works on the selected field, growing or bare", () =>
    withConsole(async (world, run) => {
        expect(await run("ripen")).toContain("Select a field first");
        const field = createField(world, [[0, 0], [100, 0], [100, 100], [0, 100]]);
        pick(world, { kind: "field", id: field.id });
        expect(await run("ripen")).toContain("Nothing grows on Field 1");
        expect(await run("ripen rice")).toStartWith("error: Crops are wheat");
        expect(field.crop).toBeNull();

        const now = today(world);
        plant(world, field.id, "oats", { ...sowing("oats", now, 0.7) });
        const { sown } = field;
        expect(field.growth!.ripe).toBeGreaterThan(now);
        expect(await run("ripen")).toBe("output: Field 1: ripe oats");
        // The same crop as was sown, only further on.
        expect(field.growth).toMatchObject({ ripe: now, yield: 0.7, drilled: true });
        expect(field.sown).toBe(sown);
        await run("ripen maize");
        expect(field.crop).toBe("maize");
        expect(field.growth!.ripe).toBeLessThanOrEqual(now);
    }));

test("weeds puts them in the crop on the selected field, whatever has been sprayed", () =>
    withConsole(async (world, run) => {
        expect(await run("weeds 40")).toContain("Select a field first");
        const field = createField(world, [[0, 0], [100, 0], [100, 100], [0, 100]]);
        pick(world, { kind: "field", id: field.id });
        expect(await run("weeds 40")).toContain("Nothing grows on Field 1");
        await run("ripen oats");
        for (const wrong of ["weeds", "weeds 101", "weeds many"]) expect(await run(wrong)).toStartWith("error: ");
        field.growth!.sprayed = today(world);
        expect(await run("weeds 40")).toBe("output: Field 1: 40% weeds");
        expect(field.growth).toMatchObject({ weeds: 0.4, sprayed: null });
    }));

test("fill works on the selected silo, and keeps grains apart on its grate", () =>
    withConsole(async (world, run) => {
        expect(await run("fill")).toContain("Select a grain silo first");
        const silo = Object.assign(new Silo(), { id: 3, name: "Grain silo 1" });
        const state = world.resource(Structures);
        state.list.push(silo);
        pick(world, { kind: "structure", id: 3 });
        expect(await run("fill rye")).toBe("output: Grain silo 1: 300,000 L. Rye");
        expect([silo.holds, silo.room]).toEqual(["rye", 0]);
        silo.grain = 10;
        await run("fill");
        expect([silo.holds, silo.grain]).toEqual(["rye", 300_000]);
        silo.grain = 0;
        silo.receive(500, "oats");
        expect(await run("fill wheat")).toContain("There is still oats on its grate");
        expect(silo.grain).toBe(0);
    }));

test("fill stacks a hay shelter with bales of one size", () =>
    withConsole(async (world, run) => {
        const shelter = Object.assign(new HayShelter(), { id: 4, name: "Hay shelter 1" });
        const state = world.resource(Structures);
        state.list.push(shelter);
        pick(world, { kind: "structure", id: 4 });
        expect(await run("fill large")).toBe("output: Hay shelter 1: 198 large bales");
        expect(await run("fill")).toBe("output: Hay shelter 1: 225 medium bales");
        expect([shelter.holds("large"), shelter.roomFor("medium")]).toEqual([0, 0]);
        expect(await run("fill hay")).toBe("output: Hay shelter 1: 225 medium hay bales");
        expect(await run("fill small hay")).toEndWith(" small hay bales");
        expect(shelter.straw).toBe(0);
        expect(await run("fill hay wheat")).toContain("Bales are small, medium, large.");
        expect(await run("fill wheat")).toContain("Bales are small, medium, large.");
    }));

test("fill gives a mill what it takes in", () =>
    withConsole(async (world, run) => {
        const mill = Object.assign(new GrainMill(), { id: 5, name: "Grain mill 1" });
        const state = world.resource(Structures);
        state.list.push(mill);
        pick(world, { kind: "structure", id: 5 });
        expect(await run("fill rye")).toBe("output: Grain mill 1: 40,000 L rye");
        expect([mill.stockOf("rye"), mill.stockOf("wheat")]).toEqual([40_000, 0]);
        expect(await run("fill maize")).toContain("error: It takes in wheat, rye, oats.");
    }));

test("goto moves the camera within the map; vehicles and stats tell what there is", () =>
    withConsole(async (world, run) => {
        const camera = world.resource(RtsCamera);
        await run("goto -120 300.5");
        expect([camera.focusX, camera.focusZ, camera.shownX]).toEqual([-120, 300.5, -120]);
        for (const bad of ["goto", "goto 5", "goto here there", "goto 99999 0"]) expect(await run(bad)).toStartWith("error:");
        expect(camera.focusX).toBe(-120);

        expect(await run("vehicles")).toBe("output: No vehicles");
        const combine = Object.assign(new CombineHarvester().place([10, 20]), { id: 7, grain: 4200, crop: "rye" });
        world.resource(Vehicles).list.push(combine);
        expect(await run("vehicles")).toBe(`output: #7 ${combine.model} · Parked · 0 km/h · fuel 100% · rye 4,200 L · at 10 20`);
        await run("stats");
        expect(world.resource(Console).lines.map((l) => l.text).at(-1)).toBe("Vehicles: 1, 0 at work · hauling jobs: 0");
    }));
