import type { World } from "@dylanebert/shallot";
import { type Calendar, today } from "./economy/clock";
import { Weather } from "./weather/state";

/** How the land looks at a time of year, each 0 to 1. */
export interface Season {
    /** ground covered with snow */
    snow: number;
    /** leaves in autumn colors */
    autumn: number;
    /** leaves fallen, or not out yet */
    bare: number;
    /** grass pale and dull */
    dull: number;
    /** new leaves and grass, light green */
    fresh: number;
}

/** Values at months of the year (0 = 1 January), joined by smooth curves around the year. */
type Track = readonly (readonly [month: number, value: number])[];

const TRACKS: Record<keyof Season, Track> = {
    snow: [[0, 1], [2, 1], [2.8, 0], [11.1, 0], [11.9, 1]],
    autumn: [[8.3, 0], [9.6, 1], [11, 1], [11.5, 0]],
    bare: [[0, 1], [3, 1], [4.1, 0], [10, 0], [11, 1]],
    dull: [[0, 1], [2.6, 1], [3.8, 0], [6, 0], [7.5, 0.25], [9, 0.35], [11.2, 1]],
    fresh: [[2.8, 0], [4.2, 1], [5, 1], [6.5, 0]],
};

function at(track: Track, month: number): number {
    const next = track.findIndex(([m]) => m > month);
    const [m1, v1] = next < 0 ? [track[0]![0] + 12, track[0]![1]] : track[next]!;
    const last = track[track.length - 1]!;
    const [m0, v0] = next === 0 ? [last[0] - 12, last[1]] : track[next < 0 ? track.length - 1 : next - 1]!;
    const t = (month - m0) / (m1 - m0);
    return v0 + (v1 - v0) * t * t * (3 - 2 * t);
}

/** The look of a date. */
export function seasonAt(now: Calendar): Season {
    const month = ((now % 12) + 12) % 12;
    return Object.fromEntries(Object.entries(TRACKS).map(([key, track]) => [key, at(track, month)])) as unknown as Season;
}

/** A date to show the land at in place of today's, or null. */
export const Scenery = { create: () => ({ month: null as Calendar | null }) };

/** mm of water in the snow that covers the ground all over. */
const WHITE = 6;

/** How the land looks now. Snow that fell lies on top of what the time of year has. */
export function seasonShown(world: World): Season {
    const { month } = world.resource(Scenery);
    const season = seasonAt(month ?? today(world));
    const fallen = month === null ? Math.min(1, world.resource(Weather).snow / WHITE) : 0;
    return { ...season, snow: Math.max(season.snow, fallen) };
}

/** "Winter": December to February, and so on. */
export const seasonName = (now: Calendar) => ["Winter", "Spring", "Summer", "Autumn"][Math.floor(((Math.floor(now) + 1) % 12) / 3)]!;
