import type { Calendar } from "../economy/clock";
import { type Crop, CROP_TYPES, type Growth, growsFrom, lookAt } from "../fields/crop-types";
import type { DayWeather } from "./spells";

/**
 * What the weather takes off a crop's yield. Each cause adds up for as long as the crop stands in it, and is kept with
 * the crop's growth (see ../fields/crop-types). It never kills a crop.
 */

export type LossCause = "dry" | "wet" | "frost" | "storm";
export type WeatherLosses = Record<LossCause, number>;

/** Most of its yield a crop can lose to the weather. */
export const MOST_LOST = 0.5;

/** Below this share of the water it can hold a soil is too dry for a crop, and above the other too wet. */
export const DRY = 0.28;
export const WET = 0.85;

/** Share of its yield a crop loses in a day of the worst of each. */
const A_DAY: WeatherLosses = { dry: 0.014, wet: 0.012, frost: 0.005, storm: 0.014 };
/** °C from which frost is hard, and how much further it falls to be at its worst. */
export const HARD_FROST = -5;
const WORST_FROST = 5;
/** mm of water in the snow on the ground that keep the frost off a crop. */
export const SNOW_COVER = 4;
/** Share of its height from which storms flatten a crop. */
const TALL = 0.8;

/** Maize roots deep and stands out dry weeks better. */
const MAIZE_THIRST = 0.6;

/** Whether a crop stands over winter, and is still small. */
export function wintering(growth: Growth, now: Calendar): boolean {
    const { from, winter } = growsFrom(growth);
    return winter && now < from + 0.5;
}

/** Whether a crop is tall enough for a storm to flatten it. */
export const flattens = (growth: Growth, now: Calendar): boolean => lookAt(growth, now).height >= TALL;

/** Whether the weather can take anything off a crop: not off one that keeps for good, nor off one that is being harvested. */
export const exposed = (growth: Growth, now: Calendar): boolean => Number.isFinite(growth.sward?.since ?? growth.spoils) && growth.kept === null && now >= growth.sown;

/** What a day would take off a crop, by cause, with its soil this wet and this much snow on it. */
export function dayLosses(crop: Crop, growth: Growth, now: Calendar, weather: DayWeather, moisture: number, snow: number): WeatherLosses {
    const out: WeatherLosses = { dry: 0, wet: 0, frost: 0, storm: 0 };
    const { height, ripeness } = lookAt(growth, now);
    const { from } = growsFrom(growth);
    // What is small needs little, and what ripens needs nothing any more.
    const thirst = now < from ? 0 : (0.4 + 0.6 * height) * (1 - ripeness) * (crop === "maize" ? MAIZE_THIRST : 1);
    if (moisture < DRY) out.dry = A_DAY.dry * ((DRY - moisture) / DRY) * thirst;
    if (moisture > WET) out.wet = A_DAY.wet * ((moisture - WET) / (1 - WET)) * (now < from ? 0.3 : 1 - ripeness);
    if (weather.temperature <= HARD_FROST && snow < SNOW_COVER && wintering(growth, now)) out.frost = A_DAY.frost * (0.4 + 0.6 * Math.min(1, (HARD_FROST - weather.temperature) / WORST_FROST));
    if (weather.kind === "storm" && height >= TALL) out.storm = A_DAY.storm * Math.min(1.2, CROP_TYPES[crop].height) * (0.5 + 0.5 * ripeness);
    return out;
}

/** Add what some days took to what a crop has lost. */
export function addLosses(growth: Growth, a: WeatherLosses, days: number): void {
    if (!a.dry && !a.wet && !a.frost && !a.storm) return;
    const lost = (growth.weather ??= { dry: 0, wet: 0, frost: 0, storm: 0 });
    // What is lost already can't be lost again.
    const left = Math.max(0, 1 - weatherLoss(growth) / MOST_LOST);
    for (const cause of Object.keys(a) as LossCause[]) lost[cause] += a[cause] * days * left;
}

/** Share of a crop's yield the weather has taken, at most MOST_LOST. */
export function weatherLoss({ weather }: Pick<Growth, "weather">): number {
    return weather ? Math.min(MOST_LOST, weather.dry + weather.wet + weather.frost + weather.storm) : 0;
}
