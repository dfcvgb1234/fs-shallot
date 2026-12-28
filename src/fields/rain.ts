import type { World } from "@dylanebert/shallot";
import { tooWetToCut } from "../weather/state";
import { Harvester } from "../vehicles";
import { lentDrivers } from "../workers";
import type { Share } from "./crew";

/**
 * Stop machines that are in their lanes while it is too wet to cut, and let them go on when it is dry. This is apart
 * from `holding`, which is for their tanks and ../haul to say: a combine that is rained off can still be emptied.
 */
export function waitOutRain(world: World, shares: readonly Pick<Share, "vehicle" | "stage" | "workFrom" | "workTo">[]): void {
    const wet = tooWetToCut(world);
    for (const { vehicle, stage, workFrom, workTo } of shares) {
        if (!wet && !vehicle.rainedOff) continue;
        if (wet) vehicle.rainedOff = stage === "working" && vehicle.target >= workFrom && vehicle.target < workTo;
        // The driver of a combine may be out emptying another; a tractor's stays. One that waits for its tank as well needs none yet.
        else if (vehicle.holding || !(vehicle instanceof Harvester) || lentDrivers(world) > 0) vehicle.rainedOff = false;
    }
}
