import type { Plugin, World } from "@dylanebert/shallot";
import { today } from "../economy/clock";
import { canAfford, formatMoney, Money, spend } from "../economy/money";
import { type Price, samplePrice } from "../economy/prices";
import { Fields } from "../fields";
import { type Point2, polygonArea } from "../fields/geometry";
import { Land, ownPlots, PLAYER, type Plot, plotOf } from "./land";
import { overlap } from "./polygons";

/** How far a piece of land's soil sample is: not taken, at the laboratory, or with its results in. One does for all of it, for good. */
export type SampleState = "none" | "lab" | "known";

export function sampleState(world: World, plot: Plot): SampleState {
    if (plot.sampledAt === undefined) return "none";
    return today(world) >= plot.sampledAt ? "known" : "lab";
}

export const priceOfSample = (plot: Plot): Price => samplePrice(polygonArea(plot.points));

/** The player's land that has its results. */
export const sampledPlots = (world: World): Plot[] => ownPlots(world).filter((p) => sampleState(world, p) === "known");

/** The player's land under an outline whose soil isn't known yet. None where nobody owns land. */
export function unsampledUnder(world: World, points: readonly Point2[]): Plot[] {
    if (!world.resource(Land).enforced) return [];
    return ownPlots(world).filter((p) => sampleState(world, p) !== "known" && overlap(points, p.points));
}

/** Whether the player knows the soil inside an outline. */
export const soilKnown = (world: World, points: readonly Point2[]): boolean => unsampledUnder(world, points).length === 0;

/** Why a piece of land's soil can't be sampled now, or null. */
export function sampleProblem(world: World, id: number): string | null {
    const plot = plotOf(world, id);
    if (!plot) return "That land is gone";
    if (plot.owner !== PLAYER) return "It isn't your land";
    if (plot.sampledAt !== undefined) return "It has been sampled already";
    const { cost } = priceOfSample(plot);
    if (!canAfford(world, cost)) return `You are ${formatMoney(cost - world.resource(Money).balance)} short`;
    return null;
}

/** What is known about the soil changed: cards of land and fields show it. */
function changed(world: World): void {
    world.resource(Land).version++;
    world.resource(Fields).version++;
}

/** Take a soil sample of a whole piece of land and send it in. Returns whether it is on its way. */
export function takeSample(world: World, id: number): boolean {
    const plot = plotOf(world, id);
    if (!plot || sampleProblem(world, id)) return false;
    const { cost, months } = priceOfSample(plot);
    if (!spend(world, cost)) return false;
    plot.sampledAt = today(world) + months;
    changed(world);
    return true;
}

const Samples = { create: () => ({ known: 0 }) };

/** Tells the cards when results come in. */
export const SamplesPlugin: Plugin = {
    name: "Samples",
    systems: [
        {
            name: "Samples/Results",
            update(world) {
                const state = world.resource(Samples);
                const known = sampledPlots(world).length;
                if (known === state.known) return;
                state.known = known;
                changed(world);
            },
        },
    ],
};
