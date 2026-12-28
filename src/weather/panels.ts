import type { World } from "@dylanebert/shallot";
import type { Field } from "../fields";
import { forecast, type LossCause, moistureOf, moistureState, Weather, warnings, weatherLoss, weatherNow } from ".";

/** What the player is told of the weather, as plain data (see ../sim/panels). */

/** Today's, or null where there is none. */
export const today = (world: World) => (world.resource(Weather).on ? { ...weatherNow(world) } : null);

/** The days ahead, what they mean for the fields, and the centimeters of snow that lie. */
export const report = (world: World) => (world.resource(Weather).on ? { days: forecast(world), warnings: warnings(world), snow: world.resource(Weather).snow } : null);

/** How wet a field is, and what the weather has taken off the crop on it. Told in steps, as the card is made anew for each. */
export function onField(world: World, field: Field) {
    const level = moistureOf(world, field);
    if (level === null) return null;
    const lost = Object.entries((field.bareSince === null && field.growth?.weather) || {}) as [LossCause, number][];
    // Together they take no more than there is to take.
    const share = lost.length ? weatherLoss(field.growth!) / Math.max(1e-9, lost.reduce((sum, [, v]) => sum + v, 0)) : 0;
    return {
        level: Math.round(level * 25) / 25,
        state: moistureState(level),
        /** shares of the yield, by what took them */
        lost: lost.map(([cause, v]) => ({ cause, share: Math.round(v * share * 100) / 100 })).filter((l) => l.share > 0),
    };
}
