import type { Calendar } from "../economy/clock";
import type { Field } from ".";
import { type Crop, type Growth, growsFrom } from "./crop-types";
import { yieldFactor } from "./rotation";

/**
 * Weeds come up with a crop and take more of its yield the longer they stand. How many there are follows from dates,
 * as the crop's own growth does (see ./crop-types), so nothing has to run while they grow.
 */

/** Share of its yield a crop loses by harvest to as many weeds as there can be. */
export const WEED_LOSS = 0.2;
/** Months weeds take to wither once they are sprayed. */
const WITHER_MONTHS = 0.15;
/** Share of the weeds there can be that come up in soil that was only just made fit to sow, in a crop that didn't stand there before. */
const PRESSURE = 0.8;
/** What working the soil takes off that, and what a crop that follows itself adds. */
const BURIED = { plough: 0.35, cultivator: 0.2, "disc-harrow": 0.15 };
const SEEDBED = 0.1;
const REPEATED = 0.2;

/** How weedy a crop will get, 0 to 1, if it is sown at a date on a bare field as it is. */
export function weedPressure({ soil, workedBy, previous, bareSince }: Pick<Field, "soil" | "workedBy" | "previous" | "bareSince">, crop: Crop, now: Calendar): number {
    const repeated = yieldFactor(previous, bareSince, crop, now) < 1;
    return Math.max(0, Math.min(1, PRESSURE - (workedBy ? BURIED[workedBy] : 0) - (soil === "fine" ? SEEDBED : 0) + (repeated ? REPEATED : 0)));
}

/** How much of the time weeds have in a crop is over at a date, 0 to 1. They wait for spring as it does. */
function progress(growth: Growth, now: Calendar): number {
    if (now >= growth.ripe) return 1;
    const { from } = growsFrom(growth);
    return Math.max(0, Math.min(1, (now - from) / (growth.ripe - from)));
}

/** Share of the ground weeds cover at a date. */
export function weedCover(growth: Growth, now: Calendar): number {
    if (!growth.weeds) return 0;
    const { sprayed } = growth;
    // They are all up when the crop is half grown.
    const t = Math.min(1, 2 * progress(growth, Math.min(now, sprayed ?? now)));
    const left = sprayed === null ? 1 : Math.max(0, 1 - (now - sprayed) / WITHER_MONTHS);
    return growth.weeds * t * t * (3 - 2 * t) * left;
}

/** Share of the yield weeds have taken by a date. Spraying stops it there. */
export function weedLoss(growth: Growth, now: Calendar): number {
    return WEED_LOSS * growth.weeds * progress(growth, Math.min(now, growth.sprayed ?? now)) ** 2;
}
