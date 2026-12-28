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
    /** Resolves to why it can't be done, for the player, or to null once it is. */
    send(command: Command): Promise<string | null>;
    /** The latest there is to show, or null while there is nothing yet. */
    look<P extends PanelName>(panel: P, ...subject: PanelSubject<P>): PanelData<P> | null;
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

/** What a panel is to show now. Null when there is nothing (yet): ask again at the next refresh. */
export const look = <P extends PanelName>(world: World, panel: P, ...subject: PanelSubject<P>): PanelData<P> | null => transportOf(world).look(panel, ...subject);

/** The latest of what is large and seldom changes. The same object until it does, so it can be drawn from in every frame. */
export function latest<P extends KeptPanel>(world: World, panel: P): PanelData<P> | null {
    const { kept } = world.resource(Client);
    const last = kept.get(panel) as PanelData<P> | undefined;
    const next = look(world, panel, ...([{ since: last?.version ?? "" }] as PanelSubject<P>));
    if (next) kept.set(panel, next);
    return next ?? last ?? null;
}
