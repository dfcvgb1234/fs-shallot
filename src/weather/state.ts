import type { World } from "@dylanebert/shallot";
import { today } from "../economy/clock";
import { Terrain } from "../terrain";
import { type Day, dayLike, dayOf, type DayWeather, dayWeather, isWet, usualWarmth, type WeatherKind } from "./spells";

declare global {
    /** Set to false by the browser checks before the page loads, to go without weather; see tests/browser-helpers.ts. */
    var farmWeather: boolean | undefined;
}

export const Weather = {
    create: () => ({
        /** Without the plugin there is no weather: it is always clear, and takes nothing off the crops. */
        on: false,
        /** weather that was asked for, in place of the map's own, for days on end */
        forced: null as { kind: WeatherKind; from: Day; days: number } | null,
        /** mm of water in the snow that has fallen and still lies */
        snow: 0,
        /** steps of the soil's water and the snow gone through (see ./moisture), and the map they are for */
        step: -1,
        terrainVersion: -1,
        /** bumped when the weather is changed by hand */
        version: 0,
    }),
};

/** The weather of a day, past or to come. */
export function weatherOn(world: World, day: Day): DayWeather {
    const { on, forced } = world.resource(Weather);
    if (!on) return { kind: "clear", rain: 0, temperature: Math.round(usualWarmth(day)) };
    const { seed } = seedOf(world);
    return forced && day >= forced.from && day < forced.from + forced.days ? dayLike(seed, day, forced.kind) : dayWeather(seed, day);
}

export const seedOf = (world: World): { seed: number } => (world.resource(Terrain).map ?? world.resource(Terrain)).settings;

export const thisDay = (world: World): Day => dayOf(today(world));

/** Today's weather. */
export const weatherNow = (world: World): DayWeather => weatherOn(world, thisDay(world));

/** Have weather of a kind from today for some days, or for good. With null the map's own weather goes on. */
export function setWeather(world: World, kind: WeatherKind | null, days = Infinity): void {
    const state = world.resource(Weather);
    state.on = true;
    state.forced = kind && { kind, from: thisDay(world), days };
    state.version++;
}

/** Go without any weather: always clear, nothing stops, and the crops neither dry out nor freeze. For checks of other things. */
export function withoutWeather(world: World): void {
    Object.assign(world.resource(Weather), { on: false, forced: null, snow: 0 });
    world.resource(Weather).version++;
}

const FALLING: Partial<Record<WeatherKind, string>> = { rain: "it is raining", storm: "there is a storm", snow: "it is snowing" };

/** Whether crops and grass are too wet to be cut: combines and mowers in their lanes stand still, and no others set out. */
export const tooWetToCut = (world: World): boolean => world.resource(Weather).on && isWet(weatherNow(world).kind);

/** Why nothing can be harvested in this weather, or null: "Too wet to harvest: it is raining". */
export const wetProblem = (world: World, verb = "harvest"): string | null => (tooWetToCut(world) ? `Too wet to ${verb}: ${FALLING[weatherNow(world).kind]}` : null);
