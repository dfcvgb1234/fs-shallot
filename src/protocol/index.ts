import type { World } from "@dylanebert/shallot";
import type { Command } from "../sim/commands";
import type { PanelData, PanelName, PanelSubject } from "../sim/panels";

/**
 * How the page and the picture talk to the rules of the game: `send` has something done and `look` asks what a panel is
 * to show. Only plain data goes to and fro, so that the rules can be on another thread. Of the rules this imports types
 * alone. What there is to send and to look at is listed in ../sim/commands and ../sim/panels.
 */

export type { Command, PanelData, PanelName };

/** The way to the rules. */
export interface Transport {
    /** Resolves to why it can't be done, for the player, or to null once it is and the page is about to draw it: what looks for it in the page's copy finds it in the next frame. */
    send(command: Command): Promise<string | null>;
    /** The latest there is to show: null when there is nothing, and undefined while that isn't known yet. */
    look<P extends PanelName>(panel: P, ...subject: PanelSubject<P>): PanelData<P> | null | undefined;
    /** What there is to show after all that was sent before. */
    ask<P extends PanelName>(panel: P, ...subject: PanelSubject<P>): Promise<PanelData<P> | null>;
    /** counts the answers that came later than what they answer. None do where the rules are on the same thread. */
    readonly answers?: number;
}

/** The panels that are large and seldom change: asked with the version that was seen last, they answer null until there is another. */
type KeptPanel = { [P in PanelName]: PanelSubject<P> extends [{ since: string }] ? P : never }[PanelName];

const Client = { create: () => ({ transport: null as Transport | null, kept: new Map<PanelName, { version: string }>() }) };

export function connect(world: World, transport: Transport): void {
    const client = world.resource(Client);
    client.transport = transport;
    client.kept.clear();
}

function transportOf(world: World): Transport {
    const { transport } = world.resource(Client);
    if (!transport) throw new Error("not connected to the rules of the game: see connect");
    return transport;
}

/** Have something done. The answer may take a moment: why it can't be, for the player, or null once it is. */
export const send = (world: World, command: Command): Promise<string | null> => transportOf(world).send(command);

/**
 * What a panel is to show now, for what looks again at the next refresh: null when there is nothing, and undefined while
 * that isn't known yet. Leave what is shown as it is then. Those in `STANDING` (./messages) are always known.
 */
export const look = <P extends PanelName>(world: World, panel: P, ...subject: PanelSubject<P>): PanelData<P> | null | undefined => transportOf(world).look(panel, ...subject);

/** What a panel is to show after all that was sent so far, for what looks only once. */
export const ask = <P extends PanelName>(world: World, panel: P, ...subject: PanelSubject<P>): Promise<PanelData<P> | null> => transportOf(world).ask(panel, ...subject);

/** Another number whenever an answer has come that was waited for: there is something new to show, and to wait on would only make it later. */
export const answers = (world: World): number => transportOf(world).answers ?? 0;

/** The latest of what is large and seldom changes. The same object until it does, so it can be drawn from in every frame. */
export function latest<P extends KeptPanel>(world: World, panel: P): PanelData<P> | null {
    const { kept } = world.resource(Client);
    const last = kept.get(panel) as PanelData<P> | undefined;
    const next = look(world, panel, ...([{ since: last?.version ?? "" }] as PanelSubject<P>));
    if (next) kept.set(panel, next);
    return next ?? last ?? null;
}
