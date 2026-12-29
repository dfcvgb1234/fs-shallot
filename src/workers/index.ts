import type { World } from "@dylanebert/shallot";
import { Clock, MONTH } from "../economy/clock";
import { canAfford, formatMoney, spend } from "../economy/money";
import { running } from "../economy/difficulty";
import { NOTICE, SEASONAL_TERM, UNPAID_LIMIT, WAGES } from "../economy/prices";
import { Intake } from "../planning/intake";
import { type FarmWorker, finished, Housing, type SeasonalStep, type Structure, type WorkerKind } from "../structures";
import { Harvester, Implement, type Vehicle, Vehicles } from "../vehicles";

/**
 * Who drives the machines. Every one that is out needs somebody: the farmer, or a worker, whoever is free. Workers
 * live in the farm's houses and are paid each month. The sandbox does without.
 *
 * A combine that stands still to have its tank emptied, or until it is dry, lends its driver to what empties one. It keeps its claim to
 * one: nothing else is started with that driver, and it drives on once somebody is free again.
 *
 * A truck that is to be loaded by the loader beside it lends its driver to that (see ../haul/loading). The two need one
 * between them: the truck stands until somebody else is free to drive it, or the loader is back in its space.
 */

export const Workers = {
    create: () => ({
        nextId: 1,
        /** months since the start that wages were paid for */
        month: 0,
        /** what the farmer drives */
        farmer: null as Vehicle | null,
        /** loaders worked by the driver of what they load */
        swaps: [] as { loader: Vehicle; from: Vehicle }[],
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

const NAMES = ["Alex", "Robin", "Kim", "Sam", "Charlie", "Noor", "Mika", "Jo", "Sasha", "Toni", "Andrea", "Chris", "Nikita", "Eli", "Lou", "Billie", "Marlow", "Remy", "Ash", "Jules"];

/** Every house workers live in or could, but for building sites. */
export const houses = (world: World): readonly Housing[] => finished(world, isHousing);
const isHousing = (s: Structure): s is Housing => s instanceof Housing;

export const workers = (world: World): FarmWorker[] => houses(world).flatMap((house) => house.residents);

/** Whether a machine stands without its driver, who works a loader. */
export const hasLentDriver = (world: World, vehicle: Vehicle): boolean => world.resource(Workers).swaps.some(({ from }) => from === vehicle);

/** Put whoever is in one machine in another. */
function change(world: World, from: Vehicle, to: Vehicle): void {
    const state = world.resource(Workers);
    if (state.farmer === from) state.farmer = to;
    for (const worker of workers(world)) if (worker.vehicle === from) worker.vehicle = to;
}

/** Have the driver of a machine that is out work a loader. */
export function lendDriver(world: World, from: Vehicle, loader: Vehicle): void {
    if (world.resource(Intake).sandbox) return;
    world.resource(Workers).swaps.push({ loader, from });
    change(world, from, loader);
}

/** End that, for either of the two: the driver goes back, unless with `back` false, when somebody else is free to drive what they came with. */
export function giveBackDriver(world: World, either: Vehicle, back = true): void {
    const state = world.resource(Workers);
    const swap = state.swaps.find(({ loader, from }) => loader === either || from === either);
    if (!swap) return;
    state.swaps.splice(state.swaps.indexOf(swap), 1);
    if (back && isOut(swap.from)) change(world, swap.loader, swap.from);
}

/** Whether a machine is out, and so needs a driver. */
const isOut = (vehicle: Vehicle): boolean => !(vehicle instanceof Implement) && vehicle.task !== null;

/** Whether a combine stands still for its tank or for the rain, and can do without its driver. */
const standsStill = (vehicle: Vehicle): boolean => vehicle instanceof Harvester && vehicle.heldUp && vehicle.speed === 0;

/** Whether a worker takes on new work. */
const willing = (worker: FarmWorker): boolean => !worker.leaving && worker.unpaidSince === null;

/** The farmer and everyone who takes on work or still has a machine to bring home. */
function drivers(world: World): number {
    let count = 1;
    for (const house of houses(world)) for (const worker of house.residents) if (willing(worker) || (worker.vehicle && isOut(worker.vehicle))) count++;
    return count;
}

/** How many machines there are of those that `is` picks out. Every search for work asks, so it makes no list. */
function countOf(world: World, is: (vehicle: Vehicle) => boolean): number {
    let count = 0;
    for (const vehicle of world.resource(Vehicles).list) if (is(vehicle)) count++;
    return count;
}

/** How many people there are to drive, busy or not. */
export const staff = (world: World): number => (world.resource(Intake).sandbox ? Infinity : drivers(world));

/** How many people are free to take out a machine. Below 0 while a combine waits for the driver it lent. */
export function freeDrivers(world: World): number {
    if (world.resource(Intake).sandbox) return Infinity;
    return drivers(world) - countOf(world, isOut) + world.resource(Workers).swaps.length;
}

/** As `freeDrivers`, with those of combines that stand still: to empty one of those, or to drive it on. */
export function lentDrivers(world: World): number {
    if (world.resource(Intake).sandbox) return Infinity;
    return drivers(world) - countOf(world, (v) => isOut(v) && !standsStill(v)) + world.resource(Workers).swaps.length;
}

/** Whether a machine on its way home may be given something else to do: not with a driver who is leaving or not paid. */
export function driverStays(world: World, vehicle: Vehicle): boolean {
    return world.resource(Intake).sandbox || workers(world).every((w) => w.vehicle !== vehicle || willing(w));
}

/** Who drives a machine, or null. */
export function driverOf(world: World, vehicle: Vehicle): string | null {
    if (vehicle.task === null) return null;
    if (world.resource(Workers).farmer === vehicle) return "You";
    return workers(world).find((w) => w.vehicle === vehicle)?.name ?? null;
}

/** Tell people and machines apart again: whoever parked is free, and what has set off gets a driver. */
function assignDrivers(world: World): void {
    const state = world.resource(Workers);
    const list = workers(world);
    const out = world.resource(Vehicles).list.filter(isOut);
    if (state.farmer && !out.includes(state.farmer)) state.farmer = null;
    for (const worker of list) if (worker.vehicle && !out.includes(worker.vehicle)) worker.vehicle = null;
    const driven = new Set([state.farmer, ...list.map((w) => w.vehicle)]);
    for (const vehicle of out) {
        if (driven.has(vehicle) || standsStill(vehicle) || hasLentDriver(world, vehicle)) continue;
        if (!state.farmer) state.farmer = vehicle;
        else {
            const lent = (at: Vehicle | null) => at !== null && standsStill(at);
            const worker = list.find((w) => !w.vehicle && willing(w)) ?? (lent(state.farmer) ? null : list.find((w) => lent(w.vehicle)));
            if (worker) worker.vehicle = vehicle;
            else if (lent(state.farmer)) state.farmer = vehicle;
        }
        driven.add(vehicle);
    }
}

/** Euros a worker of a kind earns in a month. */
export const wageOf = (world: World, kind: WorkerKind): number => (world.resource(Intake).sandbox ? 0 : Math.round(running(world, WAGES[kind])));

/** Euros that all wages come to in a month. */
export const wageBill = (world: World): number => workers(world).reduce((sum, worker) => sum + wageOf(world, worker.kind), 0);

/** Why a worker can't be hired to live in a house, or null. */
export function hireProblem(world: World, house: Housing, kind: WorkerKind): string | null {
    if (house.construction !== null) return "The house isn't finished";
    if (kind === "permanent" && house.seasonalOnly) return "Permanent workers want to live in a farmhouse";
    if (house.residents.length >= house.beds) return "Every bed is taken";
    const wage = wageOf(world, kind);
    return canAfford(world, wage) ? null : `You need a month's wage at hand: ${formatMoney(wage)}`;
}

/** Hire a worker to live in a house, from today. Returns them, or null (see `hireProblem`). */
export function hire(world: World, house: Housing, kind: WorkerKind): FarmWorker | null {
    if (hireProblem(world, house, kind)) return null;
    const state = world.resource(Workers);
    const now = world.resource(Clock).elapsed;
    const id = state.nextId++;
    const taken = new Set(workers(world).map((w) => w.name));
    const name = NAMES.map((_, i) => NAMES[(id - 1 + i) % NAMES.length]!).find((n) => !taken.has(n)) ?? `Worker ${id}`;
    const worker: FarmWorker = { id, name, kind, until: kind === "seasonal" ? now + SEASONAL_TERM * MONTH : null, reckoned: now, owed: 0, unpaidSince: null, leaving: false, vehicle: null };
    house.residents.push(worker);
    state.version++;
    return worker;
}

/** Let a permanent worker go, with notice paid. Seasonal ones go at the end of their term. */
export function dismiss(world: World, worker: FarmWorker): void {
    if (worker.kind !== "permanent" || worker.leaving) return;
    worker.leaving = true;
    worker.owed += NOTICE * wageOf(world, worker.kind);
    world.resource(Workers).version++;
}

/** Have everyone in a house leave, and hire nobody for it: it is to be sold. */
export function vacate(world: World, house: Housing): void {
    for (const step of Object.keys(house.wanted ?? {}) as SeasonalStep[]) house.wanted![step] = 0;
    for (const worker of house.residents) {
        if (worker.leaving) continue;
        if (worker.kind === "permanent") dismiss(world, worker);
        else {
            worker.leaving = true;
            world.resource(Workers).version++;
        }
    }
}

/** Add up a worker's wage to a date. */
function reckon(world: World, worker: FarmWorker, to: number): void {
    worker.owed += (wageOf(world, worker.kind) * Math.max(0, to - worker.reckoned)) / MONTH;
    worker.reckoned = Math.max(worker.reckoned, to);
}

/** Pay a worker what is owed. Returns false, and has them stop work, when there isn't enough money. */
function pay(world: World, worker: FarmWorker): boolean {
    const state = world.resource(Workers);
    if (!spend(world, worker.owed)) {
        if (worker.unpaidSince === null) state.version++;
        worker.unpaidSince ??= world.resource(Clock).elapsed;
        return false;
    }
    worker.owed = 0;
    if (worker.unpaidSince !== null) state.version++;
    worker.unpaidSince = null;
    return true;
}

/** Pay wages on the 1st and to whoever leaves, see off those who are done, and give machines their drivers. */
export function workersStep(world: World): void {
    const state = world.resource(Workers);
    const now = world.resource(Clock).elapsed;
    assignDrivers(world);
    for (; state.month < Math.floor(now / MONTH); state.month++)
        for (const worker of workers(world)) {
            reckon(world, worker, (state.month + 1) * MONTH);
            pay(world, worker);
        }
    for (const house of houses(world))
        for (const worker of [...house.residents]) {
            const going = worker.leaving && !worker.vehicle;
            if (going && worker.unpaidSince === null) reckon(world, worker, now);
            const paid = going || worker.unpaidSince !== null ? pay(world, worker) : true;
            const fedUp = worker.unpaidSince !== null && now - worker.unpaidSince >= UNPAID_LIMIT * MONTH && !worker.vehicle;
            if (!(going && paid) && !fedUp) continue;
            house.residents.splice(house.residents.indexOf(worker), 1);
            state.version++;
        }
}
