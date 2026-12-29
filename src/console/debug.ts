import type { World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { BALE_KINDS } from "../bales";
import { CROPS, GRAINS } from "../fields/crop-types";
import type { Point2 } from "../fields/geometry";
import { MapDebug } from "../map-debug";
import { ask, look, send } from "../protocol";
import { RtsCamera, snapPose } from "../rts-camera";
import { picked } from "../selection";
import type { Subject } from "../sim/debug";
import { pickAt } from "../view/ground";
import { WEATHER_KINDS } from "../weather/spells";
import { type Command, CommandError, Console, toggleCommand } from ".";

/** What a command may be about: what is picked, and the ground under the mouse or in the middle of the view. */
function subject(world: World): Subject {
    const { pointer } = world.resource(Devices);
    const hit = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
    const { focusX, focusZ } = world.resource(RtsCamera);
    const at: Point2 = hit ? [hit[0], hit[2]] : [focusX, focusZ];
    return { field: picked(world, "field"), building: picked(world, "structure"), at, pointed: hit !== null };
}

/** A command that the rules carry out and answer (../sim/debug). */
export const asked = (name: string, usage: string, help: string): Command => ({
    name,
    usage,
    help,
    async run(world, args) {
        const number = ++world.resource(Console).asked;
        const problem = await send(world, { type: "debug", ask: number, name, args: [...args], subject: subject(world) });
        if (problem) throw new CommandError(problem);
        return (await ask(world, "debugReply", { ask: number })) ?? "";
    },
});

export const DEBUG_COMMANDS: Command[] = [
    toggleCommand(
        "roads",
        "Road network, a color for each that is joined up",
        (world) => world.resource(MapDebug).roads,
        (world, on) => (world.resource(MapDebug).roads = on),
    ),
    toggleCommand(
        "bounds",
        "Building footprints and what vehicles keep clear of",
        (world) => world.resource(MapDebug).bounds,
        (world, on) => (world.resource(MapDebug).bounds = on),
    ),
    asked("vehicles", "", "Lists every vehicle: job, speed, fuel, load and place"),
    asked("where", "", "Tells about the ground under the mouse, or in the middle of the view"),
    asked("stats", "", "Counts what is on the map"),
    asked("skip", "<months>", "Goes ahead in time, working through it at speed"),
    asked("step", "[ticks]", "Pauses, and lets a tick of the game pass, a tenth of a second, or some"),
    asked("auction", "", "Has a neighbour put land up for auction, in three days"),
    asked("contracts", "", "Has neighbours and markets offer all the work they have now"),
    asked("weather", `[${WEATHER_KINDS.join("|")}|auto|off] [days]`, "Sets the weather from today on, or for some days; auto goes back to the map's own, and off does without any"),
    asked("ripen", `[${CROPS.join("|")}]`, "Makes the selected field's crop ripe, or puts another there"),
    asked("weeds", "<0-100>", "Puts so many weeds in the crop on the selected field"),
    asked("fill", `[${[...GRAINS, ...BALE_KINDS].join("|")}] [hay]`, "Fills the selected grain silo, or hay shelter with bales of a size, of straw or hay, in place of what is in it; or a seed silo, fertilizer silo or liquid tank; a mill or the like with what it takes in; a barn with animals, feed and straw; or a manure store"),
    {
        name: "goto",
        usage: "<x> <z>",
        help: "Looks at a place, in meters from the middle of the map",
        run(world, args) {
            const [x, z] = args.map(Number);
            if (args.length !== 2 || !Number.isFinite(x) || !Number.isFinite(z)) throw new CommandError("Give two numbers, as where tells them.");
            const half = look(world, "map")!.choice.size / 2;
            if (Math.max(Math.abs(x!), Math.abs(z!)) > half) throw new CommandError(`The map goes from ${-half} to ${half}.`);
            Object.assign(world.resource(RtsCamera), { focusX: x, focusZ: z });
            snapPose(world);
            return `At ${x} ${z}`;
        },
    },
];
