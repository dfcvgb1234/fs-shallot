import type { World } from "@dylanebert/shallot";
import { comingTo, requestProblem } from "../haul/goods";
import { buildingOf } from "../sim/building";
import { bringProblem, monthlyGain, Production, runningCost, SeedPlant, shownInputs, shownOutputs, standstill, statusText, supplyProblem } from ".";

/** What the card of a mill or the like shows, as plain data (see ../sim/panels). */
export function production(world: World, { id }: { id: number }) {
    const production = buildingOf(world, id, Production);
    if (!production) return null;
    const { recipe, inputs } = production;
    const still = standstill(world, production);
    const shown = new Set([...shownInputs(production), ...shownOutputs(production)]);
    return {
        on: production.on,
        status: statusText(world, production),
        /** whether it stands still, and not because it is switched off */
        stuck: still !== null && still !== "off",
        problem: supplyProblem(world, production),
        /** how much it works up in a month, and what of each good it takes in it makes */
        rate: recipe.rate,
        makes: recipe.makes.filter(({ good }) => inputs.includes(good)).map(({ good, out, yields }) => ({ good, out, yields })),
        /** the grain a seed plant takes, or null for anything else */
        takes: production instanceof SeedPlant ? production.takes : null,
        /** all it can have in store, and whether that is worth showing now */
        stock: [...new Set([...recipe.makes.map(({ good }) => good), ...recipe.makes.map(({ out }) => out)])].map((good) => ({ good, there: production.stockOf(good), room: production.capacityOf(good), shown: shown.has(good) })),
        /** euros a month */
        cost: runningCost(world, production),
        gain: monthlyGain(world, production),
        supply: inputs.map((good) => {
            const asked = production.asked[good] !== undefined;
            return {
                good,
                /** whether it is brought by itself */
                kept: !production.unsupplied.has(good),
                /** whether the player asked for it to be brought, and why they can't, or null */
                asked,
                problem: asked ? null : bringProblem(world, production, good),
                coming: comingTo(world, production, good),
                /** why what was asked for doesn't come, or null */
                waiting: asked ? requestProblem(world, { good, to: production, amount: production.spaceFor(good), least: 1 }) : null,
            };
        }),
    };
}
