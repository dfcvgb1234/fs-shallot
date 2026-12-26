import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { DepthOfField } from "../depth-of-field";
import { Clock } from "../economy/clock";
import { Money } from "../economy/money";
import { FrameStats } from "../frame-stats";
import { PathDebug } from "../path-debug";
import { Planning } from "../planning";
import { Terrain } from "../terrain";
import { complete, Console, execute, MOST_LINES } from ".";
import { registerCommands } from "./commands";

async function withConsole(check: (world: World, run: (line: string) => string) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        registerCommands(app.world);
        const { lines } = app.world.resource(Console);
        check(app.world, (line) => {
            execute(app.world, line);
            const last = lines[lines.length - 1];
            return last ? `${last.kind}: ${last.text}` : "";
        });
    } finally {
        app.dispose();
    }
}

test("on/off commands set what is said, and flip when nothing is", () =>
    withConsole((world, run) => {
        for (const [name, read] of [
            ["paths", () => world.resource(PathDebug).enabled],
            ["dof", () => world.resource(DepthOfField).enabled],
            ["fps", () => world.resource(FrameStats).shown],
            ["pause", () => world.resource(Clock).paused],
        ] as const) {
            run(`${name} on`);
            expect(read()).toBe(true);
            run(`  ${name.toUpperCase()}   OFF `);
            expect(read()).toBe(false);
            expect(run(name)).toEndWith(": on");
            expect(read()).toBe(true);
            expect(run(`${name} maybe`)).toBe(`error: Say on or off. Usage: ${name} [on|off]`);
            expect(read()).toBe(true);
        }
    }));

test("money and speed change by what is given, and not by nonsense", () =>
    withConsole((world, run) => {
        const money = world.resource(Money);
        const clock = world.resource(Clock);
        money.balance = 1000;
        expect(run("money 500")).toBe("output: Balance: €1,500");
        run("money -200");
        expect(money.balance).toBe(1300);
        for (const bad of ["money", "money lots", "money 1.5", "money 1 2"]) expect(run(bad)).toStartWith("error:");
        expect(money.balance).toBe(1300);
        run("money -99999");
        expect(money.balance).toBe(0);

        clock.paused = true;
        run("speed 10");
        expect([clock.speed, clock.paused]).toEqual([10, false]);
        for (const bad of ["speed", "speed 7", "speed 3 3"]) expect(run(bad)).toStartWith("error:");
        expect(clock.speed).toBe(10);
    }));

test("newmap takes a seed as the panel shows it, and leaves a plan alone", () =>
    withConsole((world, run) => {
        const { settings } = world.resource(Terrain);
        expect(run("newmap 00ff")).toBe("output: Building map 000000ff");
        expect(settings.seed).toBe(0xff);
        expect(run("newmap xyz")).toStartWith("error:");
        expect(run("newmap 123456789")).toStartWith("error:");
        world.resource(Planning).active = true;
        expect(run("newmap 1")).toContain("Leave the plan first");
        expect(settings.seed).toBe(0xff);
        world.resource(Planning).active = false;
        run("newmap");
        expect(settings.seed).not.toBe(0xff);
    }));

test("help lists every command, clear empties, and unknown names are told", () =>
    withConsole((world, run) => {
        const { lines, commands, history } = world.resource(Console);
        run("help");
        for (const name of commands.keys()) expect(lines.some((line) => line.text.startsWith(name))).toBe(true);
        expect(run("help speed")).toContain("speed <1|3|10|30>");
        expect(run("fly")).toBe('error: Unknown command "fly". Type help for a list.');
        expect(run("clear")).toBe("");
        run("   ");
        expect(lines).toHaveLength(0);
        expect(history).toEqual(["help", "help speed", "fly", "clear"]);
        expect(complete(world, "p")).toEqual(["paths", "pause"]);
        expect(complete(world, "MO")).toEqual(["money"]);
        for (let i = 0; i < MOST_LINES; i++) run("speed 1");
        expect(lines).toHaveLength(MOST_LINES);
    }));
