import type { World } from "@dylanebert/shallot";
import { calendarAt, Clock, DAYS_PER_MONTH, MONTH } from "../economy/clock";
import { Difficulty } from "../economy/difficulty";
import { type Field, Fields, lookAt, type Point2, statsFor } from "../fields";
import { Terrain } from "../terrain";
import { addLosses, dayLosses, DRY, exposed, WET } from "./loss";
import { lieSnow, soak, type SoilWater, soilWater } from "./soil-water";
import { type Day, dayOf } from "./spells";
import { thisDay, Weather, weatherOn } from "./state";

/** How wet the soil of each of the player's fields is, moved along with the weather. Neighbours' fields do without. */

/** Steps in a day. They are always at the same times, so it makes no difference how fast the game runs. */
const A_DAY = 4;
const STEP = MONTH / DAYS_PER_MONTH / A_DAY;
/** Days before the start that snow is looked for that would still lie. */
const LOOK_BACK = 60;

interface Wetness {
    /** how much of the water it can hold the soil has, 0 to 1 */
    level: number;
    soil: SoilWater;
    /** what `soil` was worked out for */
    points: Point2[];
    settled: number;
}

export const Moisture = { create: () => new Map<number, Wetness>() };

/** The wetness of a field, which begins as its soil is by itself. Null for a neighbour's, or without ground. */
function wetnessOf(world: World, field: Field): Wetness | null {
    if (field.owner) return null;
    const fields = world.resource(Moisture);
    const { settled } = world.resource(Terrain);
    const known = fields.get(field.id);
    if (known && known.points === field.points && known.settled === settled) return known;
    const soil = statsFor(world, field.id)?.soil;
    if (!soil) return known ?? null;
    const water = soilWater(soil);
    const wetness = { level: known?.points === field.points ? known.level : water.usual, soil: water, points: field.points, settled };
    fields.set(field.id, wetness);
    return wetness;
}

/** How wet a field is, from 0 for bone dry to 1 for under water. Null when there is no weather, or it is a neighbour's. */
export const moistureOf = (world: World, field: Field): number | null => (world.resource(Weather).on ? (wetnessOf(world, field)?.level ?? null) : null);

/** Whether that is too dry or too wet for a crop. */
export const moistureState = (level: number): "dry" | "good" | "wet" => (level < DRY ? "dry" : level > WET ? "wet" : "good");

/** Whether something grows on a field that is short of water: drier than `below`, and not ripening yet. */
export const needsWater = (world: World, field: Field, below = DRY): boolean => {
    const level = moistureOf(world, field);
    return level !== null && level < below && field.crop !== null && field.bareSince === null && lookAt(field.growth!, calendarAt(world.resource(Clock).elapsed)).ripeness < 0.5;
};

/** Give a field, or a share of it, so many millimeters of water: a liter to a square meter each. Returns how wet it is then, or null as `moistureOf` does. */
export function water(world: World, field: Field, millimeters: number, share = 1): number | null {
    const wetness = world.resource(Weather).on ? wetnessOf(world, field) : null;
    if (!wetness) return null;
    wetness.level = Math.min(1, wetness.level + (millimeters * share) / wetness.soil.holds);
    return wetness.level;
}

/** mm of snow lying on a day to come, if it falls and thaws as the weather to come has it. */
export function snowAhead(world: World, day: Day): number {
    let { snow } = world.resource(Weather);
    for (let d = thisDay(world); d < day; d++) ({ snow } = lieSnow(snow, weatherOn(world, d), 1));
    return snow;
}

/** One step: snow falls and thaws, soil takes water and dries, and crops lose what the weather takes. */
function step(world: World, i: number, own: readonly Field[]): void {
    const state = world.resource(Weather);
    const now = calendarAt(i * STEP);
    // How hard the game is counts as so many more or fewer days.
    const { weather: harm } = world.resource(Difficulty);
    const weather = weatherOn(world, dayOf(now));
    const { snow, melts } = lieSnow(state.snow, weather, 1 / A_DAY);
    state.snow = snow;
    for (const field of own) {
        const wetness = wetnessOf(world, field);
        if (!wetness) continue;
        const { crop, growth } = field;
        const stands = crop !== null && growth !== null && field.bareSince === null;
        wetness.level = soak(wetness.level, wetness.soil, weather, stands ? lookAt(growth, now).height : 0, melts, 1 / A_DAY);
        if (stands && exposed(growth, now)) addLosses(growth, dayLosses(crop, growth, now, weather, wetness.level, snow), harm / A_DAY);
    }
}

/** Bring the soil, the snow and the crops up to the date. */
export function weatherStep(world: World): void {
    const state = world.resource(Weather);
    const { version, map } = world.resource(Terrain);
    if (!state.on || !map) return;
    const fields = world.resource(Moisture);
    const last = Math.floor(world.resource(Clock).elapsed / STEP + 1e-6);
    // Another map, or a date gone back to.
    if (state.terrainVersion !== version || state.step > last) {
        if (state.terrainVersion !== version) fields.clear();
        state.terrainVersion = version;
        state.step = last;
        state.snow = 0;
        for (let day = thisDay(world) - LOOK_BACK; day < thisDay(world); day++) state.snow = lieSnow(state.snow, weatherOn(world, day), 1).snow;
    }
    if (state.step === last) return;
    const { list } = world.resource(Fields);
    const own = list.filter((field) => field.owner === 0);
    for (const id of fields.keys()) if (!own.some((field) => field.id === id)) fields.delete(id);
    while (state.step < last) step(world, ++state.step, own);
}
