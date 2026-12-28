import type { World } from "@dylanebert/shallot";
import { Clock, MONTH } from "../economy/clock";
import { Intake } from "../planning/intake";
import { buildingOf } from "../sim/building";
import { type FarmWorker, Housing, type WorkerKind } from "../structures";
import { freeDrivers, hireProblem, houses, wageBill, wageOf, Workers, workers } from ".";

/** What the panels about workers show, as plain data (see ../sim/panels). */

const personOf = (world: World, { id, name, kind, until, leaving, unpaidSince, owed, vehicle }: FarmWorker) => ({
    id,
    name,
    kind,
    leaving,
    /** what they are doing, or null */
    task: vehicle?.task ?? null,
    /** euros they wait for, or null when paid */
    unpaid: unpaidSince === null ? null : owed,
    /** months a seasonal worker stays yet, or null */
    left: until === null ? null : (until - world.resource(Clock).elapsed) / MONTH,
});
export type Person = ReturnType<typeof personOf>;

/** Who lives in a house, and who can be hired for it. */
export function housing(world: World, { id }: { id: number }) {
    const house = buildingOf(world, id, Housing);
    if (!house) return null;
    const kinds: WorkerKind[] = house.seasonalOnly ? ["seasonal"] : ["permanent", "seasonal"];
    return {
        beds: house.beds,
        residents: house.residents.map((worker) => ({ ...personOf(world, worker), wage: wageOf(world, worker.kind) })),
        hiring: kinds.map((kind) => ({ kind, wage: wageOf(world, kind), problem: hireProblem(world, house, kind) })),
        /** how many it hires by itself for each kind of work, or null */
        wanted: house.wanted ? { ...house.wanted } : null,
    };
}

/** Everybody who can drive, or null in the sandbox, where machines drive without anybody. */
export function drivers(world: World) {
    if (world.resource(Intake).sandbox) return null;
    return {
        free: Math.max(0, freeDrivers(world)),
        count: 1 + workers(world).length,
        /** euros a month */
        wages: wageBill(world),
        /** what the farmer is doing, or null */
        you: world.resource(Workers).farmer?.task ?? null,
        workers: houses(world).flatMap(({ id, name, residents }) => residents.map((worker) => ({ ...personOf(world, worker), house: { id, name } }))),
    };
}
