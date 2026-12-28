import type { Plugin, World } from "@dylanebert/shallot";
import { Clock, MONTH, today } from "../economy/clock";
import { SEASONAL_TERM } from "../economy/prices";
import { ownFields, shareLeft } from "../fields";
import { unfinished } from "../fields/crew";
import { Baling } from "../fields/baling";
import { Harvest, harvestStatus, missingToHarvest } from "../fields/harvest";
import { Irrigating } from "../fields/irrigation";
import { Mowing } from "../fields/mowing";
import { Sowing } from "../fields/sowing";
import { Tilling } from "../fields/tillage";
import { Treating } from "../fields/treatment";
import { collecting } from "../haul/bales";
import { RelocatePlugin } from "../relocate";
import type { Housing, SeasonalStep } from "../structures";
import { VehicleJobs, VehiclesPlugin } from "../vehicles";
import { hire, houses, Workers, workersStep } from ".";

/** Seasonal workers come and go by themselves: a cabin has as many as it is told to for the work there is. */

export const SEASONAL_STEPS: readonly SeasonalStep[] = ["cultivating", "sowing", "treating", "harvesting"];

/** Whether a crop stands ripe that something here can cut, or is being cut. */
function harvestDue(world: World): boolean {
    if (world.resource(Harvest).jobs.some((job) => !job.done && unfinished(job))) return true;
    if (missingToHarvest(world)) return false;
    const now = today(world);
    return ownFields(world).some(({ id, growth }) => growth && !growth.sward && growth.ripe <= now && shareLeft(growth, now) > 0 && harvestStatus(world, id).state === "none");
}

/** The kinds of work that wait to be done or are being done. */
export function activeSteps(world: World): SeasonalStep[] {
    const under = ({ jobs, waiting }: { jobs: readonly Parameters<typeof unfinished>[0][]; waiting: readonly unknown[] }) => waiting.length > 0 || jobs.some(unfinished);
    const due: Record<SeasonalStep, () => boolean> = {
        cultivating: () => under(world.resource(Tilling)),
        sowing: () => under(world.resource(Sowing)),
        treating: () => under(world.resource(Treating)) || under(world.resource(Irrigating)),
        // Making hay and bringing in the straw is part of the harvest.
        harvesting: () => harvestDue(world) || under(world.resource(Mowing)) || under(world.resource(Baling)) || collecting(world),
    };
    return SEASONAL_STEPS.filter((step) => due[step]());
}

/** How many workers a house is to have with this work going on: what it is told to for each, together, as far as there are beds. */
export function workersWanted({ wanted, beds }: Housing, steps: readonly SeasonalStep[]): number {
    return wanted ? Math.min(beds, steps.reduce((sum, step) => sum + wanted[step], 0)) : 0;
}

/** Say how many workers a cabin is to have for a kind of work. */
export function setWanted(world: World, house: Housing, step: SeasonalStep, count: number): void {
    if (!house.wanted) return;
    house.wanted[step] = Math.max(0, Math.min(house.beds, count));
    world.resource(Workers).version++;
}

/** Hire for the work there is, and at the end of a term keep who is still needed and let the others go. */
export function seasonalStep(world: World): void {
    const now = world.resource(Clock).elapsed;
    const state = world.resource(Workers);
    const steps = activeSteps(world);
    for (const house of houses(world)) {
        const target = workersWanted(house, steps);
        for (const worker of house.residents) {
            if (worker.until === null || worker.until > now) continue;
            // One who was about to go is kept as gladly as another is hired.
            const others = house.residents.filter((w) => w !== worker && !w.leaving).length;
            if (others < target && worker.unpaidSince === null) Object.assign(worker, { until: now + SEASONAL_TERM * MONTH, leaving: false });
            else if (worker.leaving) continue;
            else worker.leaving = true;
            state.version++;
        }
        while (house.residents.filter((w) => !w.leaving).length < target && hire(world, house, "seasonal"));
    }
}

export const WorkersPlugin: Plugin = {
    name: "Workers",
    // After all that sends machines out.
    dependencies: [VehiclesPlugin, RelocatePlugin],
    initialize(world) {
        world.resource(VehicleJobs).push((w) => {
            seasonalStep(w);
            workersStep(w);
        });
    },
};
