import type { Soil } from "../terrain/soil";
import type { DayWeather } from "./spells";

/** How wet a field's soil gets and how fast it dries, as a share of all the water it can hold. */

/** What decides how a soil takes water. */
export interface SoilWater {
    /** mm it holds when it is full */
    holds: number;
    /** share a day that runs off of what is more than it keeps */
    drains: number;
    /** how wet it is by itself, 0 to 1, and mm a day that come up from below when it is drier than that */
    usual: number;
    rises: number;
}

/** Share of what it holds that a soil keeps against draining. */
const KEEPS = 0.65;
/** mm a day that dry up for each °C, off bare soil and under a grown crop. */
const DRIES_BARE = 0.07;
const DRIES_GROWN = 0.18;
/** How much sun and wind each kind of weather has for it. */
const SUN = { clear: 1.15, cloudy: 0.75, rain: 0.3, storm: 0.4, snow: 0.1, frost: 0.2 };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function soilWater({ clay, silt, organic, moisture, drainage }: Soil): SoilWater {
    return {
        holds: clamp(50 + 1.4 * clay + 0.6 * silt + 4 * organic, 65, 160),
        drains: 0.05 + 0.6 * drainage,
        usual: clamp(moisture, 0.1, 0.9),
        rises: 3 * Math.max(0, moisture - 0.25),
    };
}

/** How wet soil is some part of a day on. `grown` is how much of a crop stands on it, 0 to 1; `melts` is mm of snow that thaw in a day. */
export function soak(level: number, soil: SoilWater, weather: DayWeather, grown: number, melts: number, days: number): number {
    const { holds, drains, usual, rises } = soil;
    // Snow only wets the soil once it melts.
    const falls = (weather.kind === "snow" ? 0 : weather.rain) + melts;
    // The drier it is, the harder what is left is held.
    const dries = Math.max(0, weather.temperature) * (DRIES_BARE + (DRIES_GROWN - DRIES_BARE) * grown) * SUN[weather.kind] * Math.min(1, level / 0.35);
    const risen = rises * clamp((usual - level) / 0.2, 0, 1);
    let next = level + ((falls + risen - dries) * days) / holds;
    if (next > KEEPS) next = KEEPS + (next - KEEPS) * Math.exp(-drains * days);
    return clamp(next, 0, 1);
}

/** mm of snow lying after part of a day, and how much of it thaws in a day. */
export function lieSnow(snow: number, { kind, rain, temperature }: DayWeather, days: number): { snow: number; melts: number } {
    if (kind === "snow") return { snow: snow + rain * days, melts: 0 };
    const melts = Math.min(snow / days, Math.max(0, temperature) * 1.5 + rain * 0.5);
    return { snow: Math.max(0, snow - melts * days), melts };
}
