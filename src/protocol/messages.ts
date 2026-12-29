import type { Command } from "../sim/commands";
import type { Changes } from "../sim/copy";
import type { PanelName } from "../sim/panels";
import type { HostStart } from "./host";

/** What the page and the rules send each other when they are on threads of their own: the page's side is ./remote, that of the rules ./worker. */

/** A panel, and what it is to look at if it takes that. */
export type Ask = [panel: PanelName, ...subject: unknown[]];
/** What a panel shows, by the text its ask is known by. */
export type Shown = [key: string, data: unknown];
export const keyOf = (ask: Ask): string => JSON.stringify(ask);
/** The same for whichever version of a panel was seen last: only the latest ask of them is still waited for. */
export const slotOf = (ask: Ask): string => JSON.stringify(ask, (key, value) => (key === "since" ? undefined : value));

/** Small panels that much depends on at any moment. They come with everything the rules send, asked for or not. */
export const STANDING: readonly PanelName[] = ["topBar", "dock", "moment", "map", "buildMenu"];

/**
 * What a brush orders in every frame. What panels show isn't worked out after each of these, but once in the next step:
 * else the rules fall behind the frames, and all that is done after the stroke waits until they have caught up.
 */
export const STREAMED: ReadonlySet<Command["type"]> = new Set(["shapeGround", "clearPlants"] as const);

/** Whether what was last asked for so many milliseconds and steps ago isn't looked at any more. Both, as a slow computer draws few frames. */
export const forgotten = (ms: number, steps: number): boolean => ms > 1000 && steps > 20;

export type ToRules =
    | { type: "start"; start: HostStart }
    /** let so many seconds pass, and tell what changed and what these panels show */
    | { type: "step"; seconds: number; asks: Ask[]; timed: boolean }
    /** tell what a panel shows at once, and from then on when something is ordered */
    | { type: "look"; ask: Ask }
    | { type: "command"; id: number; command: Command }
    | { type: "ask"; id: number; ask: Ask };

/** What parts of the rules took, in milliseconds. */
export type Timings = [name: string, ms: number][];

export type FromRules =
    | { type: "stepped"; changes: Changes; shown: Shown[]; timings: Timings | null }
    | { type: "shown"; shown: Shown[] }
    /** `value` is why a command can't be done, or what a panel shows; what the panels show since the command comes along, unless it is one of `STREAMED` */
    | { type: "answer"; id: number; value: unknown; shown: Shown[] }
    | { type: "failed"; id: number; reason: string };
