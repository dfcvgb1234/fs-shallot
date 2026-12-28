import type { World } from "@dylanebert/shallot";
import { bank, bankNews, market, supplies, topBar } from "../economy/panels";
import { machine, machines, paths, routes } from "../vehicles/panels";
import { drivers, housing } from "../workers/panels";

/**
 * All that can be looked up about the game from outside the rules, by name: what a panel shows, as plain data with
 * nothing in it that belongs to the rules. Some take what to look at. They change nothing.
 */
export const PANELS = { topBar, bank, bankNews, market, supplies, housing, drivers, machines, machine, paths, routes };

type Panels = typeof PANELS;
export type PanelName = keyof Panels;
/** What a panel shows. */
export type PanelData<P extends PanelName> = NonNullable<ReturnType<Panels[P]>>;
/** What a panel has to be told to look at, as the arguments that takes. */
export type PanelSubject<P extends PanelName> = Parameters<Panels[P]> extends [World, infer Subject] ? [subject: Subject] : [];

export function panelData<P extends PanelName>(world: World, panel: P, ...subject: PanelSubject<P>): PanelData<P> {
    return (PANELS[panel] as (world: World, ...subject: unknown[]) => PanelData<P>)(world, ...subject);
}
