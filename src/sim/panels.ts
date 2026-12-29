import type { World } from "@dylanebert/shallot";
import { barn, manure } from "../animals/panels";
import { area } from "../areas/panels";
import { barrier } from "../barriers/panels";
import { contractNews, contracts } from "../contracts/panels";
import { auction, auctionNews, land, map, mapWorth, plot, sample, soil } from "../countryside/panels";
import { bank, bankNews, difficulty, market, supplies, topBar } from "../economy/panels";
import { loanOffers } from "../economy/purchases";
import { field, fields, rotations } from "../fields/panels";
import { buildMenu, dock, earthworks, newest, plan, planMap, projects } from "../planning/panels";
import { production } from "../production/panels";
import { network, road } from "../roads/panels";
import { bounds, building, flatStorage, parking, shop, water } from "../structures/panels";
import { machine, machines, paths, routes } from "../vehicles/panels";
import { moment, report as weatherReport, today as weather } from "../weather/panels";
import { drivers, housing } from "../workers/panels";
import { debugReply } from "./debug";
import { save } from "./save";

/**
 * All that can be looked up about the game from outside the rules, by name: what a panel shows, as plain data with
 * nothing in it that belongs to the rules. Some take what to look at. They change nothing.
 */
export const PANELS = {
    topBar, bank, bankNews, loanOffers, difficulty,
    building, parking, flatStorage, shop, market, supplies, production, barn, manure, water, housing,
    road, area, barrier,
    fields, field, rotations, sample, contracts, contractNews, weather, weatherReport,
    dock, land, plot, auctionNews, auction, plan, projects, planMap, buildMenu, earthworks, newest,
    drivers, machines, machine, paths, routes,
    moment, map, mapWorth, soil, network, bounds, debugReply,
    // Large, and work to make: only ever asked for, never looked at.
    save,
};

type Panels = typeof PANELS;
export type PanelName = keyof Panels;
/** What a panel shows. */
export type PanelData<P extends PanelName> = NonNullable<ReturnType<Panels[P]>>;
/** What a panel has to be told to look at, as the arguments that takes. */
export type PanelSubject<P extends PanelName> = Parameters<Panels[P]> extends [World, infer Subject] ? [subject: Subject] : [];

export function panelData<P extends PanelName>(world: World, panel: P, ...subject: PanelSubject<P>): PanelData<P> {
    return (PANELS[panel] as (world: World, ...subject: unknown[]) => PanelData<P>)(world, ...subject);
}
