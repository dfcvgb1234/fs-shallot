import type { World } from "@dylanebert/shallot";

/** Something the console can do. Its reply is printed, once it is there; throw a `CommandError` for input it cannot use. */
export interface Command {
    name: string;
    /** its arguments, e.g. "[on|off]" */
    usage: string;
    help: string;
    run(world: World, args: readonly string[]): string | Promise<string>;
}

/** What was typed after a command makes no sense to it. The message is printed, with the usage. */
export class CommandError extends Error {}

export interface ConsoleLine {
    kind: "input" | "output" | "error";
    text: string;
}

/** Oldest lines and entries go when there are more than this. */
export const MOST_LINES = 200;
const MOST_HISTORY = 50;

/** The command console: what it knows and what it printed. Its window is in `../ui-console`. */
export const Console = {
    create: () => ({
        open: false,
        lines: [] as ConsoleLine[],
        /** goes up whenever `lines` changes */
        version: 0,
        /** what was typed, oldest first */
        history: [] as string[],
        commands: new Map<string, Command>(),
        /** counts what the rules were asked */
        asked: 0,
    }),
};

export function register(world: World, ...commands: Command[]): void {
    for (const command of commands) world.resource(Console).commands.set(command.name, command);
}

export const usageOf = ({ name, usage }: Command) => (usage ? `${name} ${usage}` : name);

/** Add lines to what the console shows. */
export function print(world: World, kind: ConsoleLine["kind"], text: string): void {
    const state = world.resource(Console);
    state.lines.push(...text.split("\n").map((line) => ({ kind, text: line })));
    state.lines.splice(0, state.lines.length - MOST_LINES);
    state.version++;
}

export function clearLines(world: World): void {
    const state = world.resource(Console);
    state.lines.length = 0;
    state.version++;
}

/** Run one typed line, and print it and the reply. What the page can do by itself is done when this returns; the rules may take a moment. */
export async function execute(world: World, line: string): Promise<void> {
    const { commands, history } = world.resource(Console);
    const typed = line.trim();
    if (!typed) return;
    if (history[history.length - 1] !== typed) history.push(typed);
    history.splice(0, history.length - MOST_HISTORY);
    print(world, "input", typed);

    const [name, ...args] = typed.split(/\s+/);
    const command = commands.get(name!.toLowerCase());
    if (!command) return print(world, "error", `Unknown command "${name}". Type help for a list.`);
    try {
        const answer = command.run(world, args);
        const reply = typeof answer === "string" ? answer : await answer;
        if (reply) print(world, "output", reply);
    } catch (error) {
        if (!(error instanceof CommandError)) throw error;
        print(world, "error", `${error.message} Usage: ${usageOf(command)}`);
    }
}

/** The command names that start with what was typed, in order. */
export function complete(world: World, prefix: string): string[] {
    return [...world.resource(Console).commands.keys()].filter((name) => name.startsWith(prefix.toLowerCase())).sort();
}

/** A command that turns something on or off, or the other way when neither is said. */
export function toggleCommand(name: string, label: string, get: (world: World) => boolean, set: (world: World, on: boolean) => unknown): Command {
    return {
        name,
        usage: "[on|off]",
        help: `${label} on or off`,
        run(world, args) {
            const wanted = args[0]?.toLowerCase();
            if (args.length > 1 || (wanted !== undefined && wanted !== "on" && wanted !== "off")) throw new CommandError("Say on or off.");
            const on = wanted === undefined ? !get(world) : wanted === "on";
            set(world, on);
            return `${label}: ${on ? "on" : "off"}`;
        },
    };
}
