/// <reference lib="webworker" />
import { Clock } from "../economy/clock";
import { perform } from "../sim/commands";
import type { Changes } from "../sim/copy";
import { panelData, type PanelName } from "../sim/panels";
import { Host } from "./host";
import { type Ask, forgotten, type FromRules, keyOf, type Shown, slotOf, STANDING, STREAMED, type Timings, type ToRules } from "./messages";

/** The rules of the game on a thread of their own. The page says when to go on, a frame at a time, so that they stand still when it does. */

const post = (message: FromRules, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer);

/** Most milliseconds that driving gets of a step that stands for so many seconds. Nothing waits for it but the next step, so it may take most of that time. */
const budgetFor = (seconds: number): number => Math.min(30, Math.max(12, seconds * 800));

let host: Host | null = null;
/** a limit of its own that it was started with, in place of `budgetFor` */
let budget: number | undefined;
let steps = 0;
/** The panels that are being looked at, by their `slotOf`, and when they last were. */
const watched = new Map<string, { ask: Ask; at: number; step: number }>();

const watch = (ask: Ask) => watched.set(slotOf(ask), { ask, at: performance.now(), step: steps });

function show([panel, ...subject]: Ask): unknown {
    try {
        return (panelData as (world: unknown, panel: PanelName, ...subject: unknown[]) => unknown)(host!.world, panel, ...subject);
    } catch (error) {
        console.error(`the ${panel} panel failed`, error);
        return null;
    }
}

const showAll = (asks: Iterable<Ask>): Shown[] => [...asks].map((ask) => [keyOf(ask), show(ask)]);
const standing = STANDING.map((panel): Ask => [panel]);

/** What was made for the page alone, and can be handed over without copying it. */
function handedOver({ ground, grids, looks, moves }: Changes): Transferable[] {
    const parts = [ground?.map.heights, ground?.shown?.heights, ground?.waterDistance, looks?.data, moves?.numbers, ...Object.values(grids).flatMap(({ pages }) => pages.map(({ data }) => data))];
    return parts.flatMap((part) => part?.buffer ?? []);
}

function step(seconds: number, asks: Ask[], timed: boolean): void {
    const { world } = host!;
    const now = performance.now();
    steps++;
    asks.forEach(watch);
    const timings: Timings = [];
    world.recordSink = timed ? (name, [, ms]) => timings.push([name, ms!]) : undefined;
    world.resource(Clock).budget = budget ?? budgetFor(seconds);
    try {
        world.step(seconds);
    } catch (error) {
        // The page waits for this step before it asks for another: without an answer the game would stand still.
        console.error("a step of the rules failed", error);
    }
    const changes = host!.changes();
    const shown = showAll([...standing, ...asks]);
    post({ type: "stepped", changes, shown, timings: timed ? [["", performance.now() - now], ...timings] : null }, handedOver(changes));
}

/** All that is being looked at, as it is now. */
function watching(): Shown[] {
    const now = performance.now();
    for (const [key, { at, step }] of watched) if (forgotten(now - at, steps - step)) watched.delete(key);
    return showAll([...standing, ...[...watched.values()].map(({ ask }) => ask)]);
}

self.onmessage = async ({ data }: MessageEvent<ToRules>) => {
    if (data.type === "start") {
        budget = data.start.budget;
        try {
            host = await Host.start(data.start);
        } catch (error) {
            return post({ type: "failed", id: 0, reason: String(error) });
        }
        const changes = host.changes();
        return post({ type: "stepped", changes, shown: showAll(standing), timings: null }, handedOver(changes));
    }
    if (data.type === "step") return step(data.seconds, data.asks, data.timed);
    if (data.type === "look") {
        watch(data.ask);
        return post({ type: "shown", shown: showAll([data.ask]) });
    }
    const { id } = data;
    try {
        const value = data.type === "command" ? perform(host!.world, data.command) : show(data.ask);
        post({ type: "answer", id, value, shown: data.type === "command" && !STREAMED.has(data.command.type) ? watching() : [] });
    } catch (error) {
        console.error(error);
        post({ type: "failed", id, reason: String(error) });
    }
};
