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

/** Small panels that much depends on at any moment. They come with everything the rules send, asked for or not. */
export const STANDING: readonly PanelName[] = ["topBar", "dock", "moment", "map", "buildMenu"];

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
    /** `value` is why a command can't be done, or what a panel shows; what the panels show since the command comes along */
    | { type: "answer"; id: number; value: unknown; shown: Shown[] }
    | { type: "failed"; id: number; reason: string };
