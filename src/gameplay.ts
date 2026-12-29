import type { World } from "@dylanebert/shallot";
import { AutoPause } from "./auto-pause";
import { type Checks, oneOf, yesNo } from "./preferences";
import { LAND_UNITS, type LandUnit, Units } from "./units";

/** The player's own choices on the Gameplay page. The rest of it is the game's (see economy/difficulty). */
export interface Gameplay {
    pauseForPlan: boolean;
    pauseForAuction: boolean;
    pauseForBank: boolean;
    landUnit: LandUnit;
}

export const GAMEPLAY: Checks<Gameplay> = { pauseForPlan: yesNo, pauseForAuction: yesNo, pauseForBank: yesNo, landUnit: oneOf(LAND_UNITS) };

export function currentGameplay(world: World): Gameplay {
    const { plan, auction, bank } = world.resource(AutoPause);
    return { pauseForPlan: plan, pauseForAuction: auction, pauseForBank: bank, landUnit: world.resource(Units).land };
}

export function applyGameplay(world: World, { pauseForPlan, pauseForAuction, pauseForBank, landUnit }: Partial<Gameplay>): void {
    const pause = world.resource(AutoPause);
    if (pauseForPlan !== undefined) pause.plan = pauseForPlan;
    if (pauseForAuction !== undefined) pause.auction = pauseForAuction;
    if (pauseForBank !== undefined) pause.bank = pauseForBank;
    if (landUnit !== undefined) world.resource(Units).land = landUnit;
}
