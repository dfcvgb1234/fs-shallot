import type { World } from "@dylanebert/shallot";
import { Clock, type Speed } from "../economy/clock";
import { Loans, payOff, payOffProblem } from "../economy/loans";
import { markets, setSellOrder } from "../economy/market";
import { buyProblem, buySupply, liquidProblem, setAutoBuy, setLiquid } from "../economy/supplies";
import type { Crop } from "../fields";
import { baleProblem, startBaling } from "../fields/baling";
import { harvestProblem, startHarvest } from "../fields/harvest";
import { irrigateProblem, startIrrigation } from "../fields/irrigation";
import { mowingProblem, startMowing } from "../fields/mowing";
import { assignRotation, createRotation, type Step } from "../fields/rotation";
import { sowProblem, startSowing } from "../fields/sowing";
import { startTilling, tillProblem } from "../fields/tillage";
import { startTreatment, treatProblem } from "../fields/treatment";
import type { Good, MarketGood } from "../goods";
import { Housing, type Liquid, LiquidTank, Market, type SeasonalStep, type Structure, SupplyStore, type WorkerKind } from "../structures";
import type { TillageCategory, Treatment } from "../vehicles";
import { dismiss, hire, hireProblem, workers } from "../workers";
import { setWanted } from "../workers/seasonal";
import { buildingOf } from "./building";

/**
 * All a player can have done, by name. What it is given is plain data that names things by their id, so that it can
 * come from another thread; each returns why it can't be, for the player, or null once it is done.
 */

const GONE = "It is no longer there";

/** The first reason something can't be done, or null once it was. */
const attempt = (problem: string | null, start: () => unknown): string | null => problem ?? (start() ? null : "It can't be done now");

/** Do something with a building that may have been taken down since the player saw it. */
function at<S extends Structure>(world: World, id: number, kind: abstract new (...args: never[]) => S, act: (building: S) => string | null | void): string | null {
    const building = buildingOf(world, id, kind);
    return building ? (act(building) ?? null) : GONE;
}

export const COMMANDS = {
    // Time.
    pause(world: World) {
        const clock = world.resource(Clock);
        clock.paused = !clock.paused;
        return null;
    },
    speed(world: World, { speed }: { speed: Speed }) {
        Object.assign(world.resource(Clock), { speed, paused: false });
        return null;
    },

    // Field work.
    harvest: (world: World, { field }: { field: number }) => attempt(harvestProblem(world, field), () => startHarvest(world, field)),
    mow: (world: World, { field }: { field: number }) => attempt(mowingProblem(world, field), () => startMowing(world, field)),
    bale: (world: World, { field }: { field: number }) => attempt(baleProblem(world, field), () => startBaling(world, field)),
    irrigate: (world: World, { field }: { field: number }) => attempt(irrigateProblem(world, field), () => startIrrigation(world, field)),
    sow: (world: World, { field, crop }: { field: number; crop: Crop }) => attempt(sowProblem(world, field, crop), () => startSowing(world, field, crop)),
    till: (world: World, { field, tool }: { field: number; tool: TillageCategory }) => attempt(tillProblem(world, field, tool), () => startTilling(world, field, tool)),
    treat: (world: World, { field, treatment }: { field: number; treatment: Treatment }) => attempt(treatProblem(world, field, treatment), () => startTreatment(world, field, treatment)),
    rotate(world: World, { fields, steps }: { fields: number[]; steps: Step[] }) {
        assignRotation(world, fields, createRotation(world, steps).id);
        return null;
    },

    // Money and goods.
    /** Sell an amount: 0 for no more, Infinity for all there is. To the first market there is, if none is named. */
    sell(world: World, { market = markets(world)[0]?.id, good, amount }: { market?: number; good: MarketGood; amount: number }) {
        return market === undefined ? "There is no market" : at(world, market, Market, (to) => setSellOrder(world, to, good, amount));
    },
    payOff: (world: World, { loan }: { loan: number }) => attempt(payOffProblem(world, loan), () => payOff(world, loan)),
    /** The player has read what the bank had to say. */
    bankNewsRead(world: World) {
        world.resource(Loans).news = "";
        return null;
    },
    buySupply: (world: World, { store, good, amount }: { store: number; good: Good; amount: number }) =>
        at(world, store, SupplyStore, (into) => attempt(buyProblem(world, into, good, amount), () => buySupply(world, into, good, amount))),
    autoBuy: (world: World, { store, good, on }: { store: number; good: Good; on: boolean }) => at(world, store, SupplyStore, (into) => setAutoBuy(world, into, good, on)),
    setLiquid: (world: World, { store, liquid }: { store: number; liquid: Liquid }) =>
        at(world, store, LiquidTank, (tank) => (tank.liquid === liquid ? null : attempt(liquidProblem(tank), () => setLiquid(world, tank, liquid)))),

    // Workers.
    hire: (world: World, { house, kind }: { house: number; kind: WorkerKind }) => at(world, house, Housing, (home) => attempt(hireProblem(world, home, kind), () => hire(world, home, kind))),
    dismiss(world: World, { worker }: { worker: number }) {
        const found = workers(world).find((w) => w.id === worker);
        if (!found) return "They no longer work here";
        dismiss(world, found);
        return null;
    },
    /** How many seasonal workers a house hires by itself for a kind of work. */
    setWanted: (world: World, { house, step, count }: { house: number; step: SeasonalStep; count: number }) => at(world, house, Housing, (home) => setWanted(world, home, step, count)),
};

type Commands = typeof COMMANDS;
/** An order, as plain data: `{ type: "harvest", field: 3 }`. */
export type Command = { [T in keyof Commands]: Parameters<Commands[T]> extends [World, infer Args] ? { type: T } & Args : { type: T } }[keyof Commands];

/** Carry out an order. Returns why it can't be, or null. */
export function perform(world: World, command: Command): string | null {
    const act = COMMANDS[command.type] as (world: World, args: Command) => string | null;
    return act(world, command);
}
