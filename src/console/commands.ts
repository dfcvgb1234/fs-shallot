import type { World } from "@dylanebert/shallot";
import { toggleBench } from "../bench";
import { DepthOfField } from "../depth-of-field";
import { SPEEDS } from "../economy/clock";
import { FrameStats } from "../frame-stats";
import { newWorld } from "../game";
import { startOver } from "../new-game";
import { PathDebug } from "../path-debug";
import { look, send } from "../protocol";
import { randomSeed } from "../terrain";
import { planOpen } from "../open-plan";
import { asked, DEBUG_COMMANDS } from "./debug";
import { clearLines, type Command, CommandError, Console, register, toggleCommand, usageOf } from ".";

const COMMANDS: Command[] = [
    {
        name: "help",
        usage: "[command]",
        help: "Lists the commands, or tells about one",
        run(world, [name]) {
            const { commands } = world.resource(Console);
            const about = (command: Command) => `${usageOf(command).padEnd(20)} ${command.help}`;
            if (!name) return [...commands.values()].map(about).join("\n");
            const command = commands.get(name.toLowerCase());
            if (!command) throw new CommandError(`There is no command "${name}".`);
            return about(command);
        },
    },
    {
        name: "clear",
        usage: "",
        help: "Empties the console",
        run(world) {
            clearLines(world);
            return "";
        },
    },
    toggleCommand(
        "paths",
        "Vehicle paths and waypoints",
        (world) => world.resource(PathDebug).enabled,
        (world, on) => (world.resource(PathDebug).enabled = on),
    ),
    toggleCommand(
        "dof",
        "Depth of field",
        (world) => world.resource(DepthOfField).enabled,
        (world, on) => (world.resource(DepthOfField).enabled = on),
    ),
    toggleCommand(
        "fps",
        "FPS counter",
        (world) => world.resource(FrameStats).shown,
        (world, on) => (world.resource(FrameStats).shown = on),
    ),
    {
        name: "bench",
        usage: "",
        help: "Measures how fast the game draws in a row of views, and prints a table to copy; ?profile in the address adds what the rules, drawing and the graphics card each take",
        run(world, args) {
            if (args.length) throw new CommandError("It takes nothing after it.");
            return toggleBench(world);
        },
    },
    {
        name: "newmap",
        usage: "[seed]",
        help: "Starts a new game on a new map, from a seed as the menu shows it or a random one",
        run(world, args) {
            const [seed] = args;
            if (args.length > 1 || (seed !== undefined && !/^[0-9a-f]{1,8}$/i.test(seed))) throw new CommandError("A seed is up to 8 digits, 0–9 and a–f.");
            // As in the menu: a new map would lose the plan.
            if (planOpen(world)) return "Leave the plan first: a new map would lose it.";
            const land = { ...look(world, "map")!.choice, seed: seed === undefined ? randomSeed() : Number.parseInt(seed, 16) };
            if (!startOver(land)) newWorld(world, land);
            return `Building map ${land.seed.toString(16).padStart(8, "0")}`;
        },
    },
    asked("money", "<amount>", "Adds money, or takes it away when negative"),
    asked("score", "<number>", "Sets your credit score"),
    toggleCommand(
        "pause",
        "Pause",
        (world) => look(world, "topBar")!.paused,
        (world, on) => send(world, { type: "pause", on }),
    ),
    {
        name: "speed",
        usage: `<${SPEEDS.join("|")}>`,
        help: "Sets how fast time goes",
        run(world, args) {
            const speed = SPEEDS.find((s) => String(s) === args[0]);
            if (args.length !== 1 || !speed) throw new CommandError(`Time goes at ${SPEEDS.join(", ")} times normal speed.`);
            send(world, { type: "speed", speed });
            return `Speed: ${speed}×`;
        },
    },
];

/** Give the console the game's commands. A new one is another entry in the list above, or in ./debug. */
export function registerCommands(world: World): void {
    register(world, ...COMMANDS, ...DEBUG_COMMANDS);
}
