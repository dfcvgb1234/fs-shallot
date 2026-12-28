import type { World } from "@dylanebert/shallot";
import { durationText, today } from "../economy/clock";
import { plotOf } from "./land";
import { priceOfSample, sampleProblem, sampleState } from "./samples";

/** What the player is shown of land, as plain data (see ../sim/panels). */

/** What there is to do or wait for until the soil of a piece of land is known; null when it is. */
export function sample(world: World, { plot: id }: { plot: number }) {
    const plot = plotOf(world, id);
    const state = plot && sampleState(world, plot);
    if (!plot || state === "known") return null;
    const { cost, months } = priceOfSample(plot);
    return {
        plot: id,
        /** in how long the results come, or null when none was taken */
        results: state === "lab" ? durationText(plot.sampledAt! - today(world)) : null,
        problem: state === "lab" ? null : sampleProblem(world, id),
        cost,
        takes: durationText(months),
    };
}
