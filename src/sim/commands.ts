import type { World } from "@dylanebert/shallot";
import { AnimalBarn, buyAnimals, buyProblem as animalProblem, keepBack, sellAtOnce, sendProblem, sendToMarket, setBrought } from "../animals";
import { deleteArea, renameArea } from "../areas";
import { deleteBarrier, deleteGate } from "../barriers";
import { clearBales } from "../bales";
import { acceptContract, acceptProblem, type Contract, contractOf, Contracts, giveUp, isFieldContract, lookedAt, startProblem, startWork, type Way } from "../contracts";
import { askedPrice, attend, Auctions, bidProblem, leaveAuction, mayLeave, playerBid, settleAuction } from "../countryside/auction";
import { buyPlot, buyProblem as landProblem, Land } from "../countryside/land";
import { type MapChoice, makeMap } from "../countryside/choice";
import { sampleProblem, takeSample } from "../countryside/samples";
import { Clock, type Speed } from "../economy/clock";
import type { DifficultyChoice } from "../economy/difficulty";
import { Loans, payOff, payOffProblem, setDifficulty } from "../economy/loans";
import { markets, setSellOrder } from "../economy/market";
import { type Bay, borrow } from "../economy/purchases";
import { buyProblem, buySupply, liquidProblem, setAutoBuy, setLiquid } from "../economy/supplies";
import { type Crop, deleteField, type Field, fieldById, Fields, renameField, setCrop } from "../fields";
import { chooseStep, skipStep } from "../fields/automation";
import type { Grain } from "../fields/crop-types";
import { baleProblem, cancelBaling, startBaling } from "../fields/baling";
import { FieldWorks } from "../fields/crew";
import { harvestProblem, startHarvest } from "../fields/harvest";
import { cancelIrrigation, irrigateProblem, startIrrigation } from "../fields/irrigation";
import { cancelMowing, mowingProblem, startMowing } from "../fields/mowing";
import { addStep, assignRotation, createRotation, deleteRotation, moveStepUp, removeStep, renameRotation, setBaling, setCare, type Step } from "../fields/rotation";
import { cancelSowing, sowProblem, startSowing } from "../fields/sowing";
import { switchSprinkler } from "../fields/sprinkling";
import { ploughUp, ploughUpProblem } from "../fields/sward";
import { cancelTilling, startTilling, tillProblem } from "../fields/tillage";
import { cancelTreatment, startTreatment, treatProblem } from "../fields/treatment";
import type { Point2 } from "../fields/geometry";
import type { Good, MarketGood } from "../goods";
import { divideProblem, divideStorage, reserveCompartment, reserveProblem } from "../haul/dividing";
import { shortage } from "../economy/money";
import { cancelProject, confirmPlan, confirmProblem, discardPlan, Intake, Planning, planSurface, removeItems, setPlanning, undoPlan } from "../planning";
import { type Drawn, layDown } from "../planning/drawn";
import { endShaping, shapeGround } from "../planning/shaping";
import { bring, bringProblem, Production, SeedPlant, setSupplied, setSwitched, setTakes, stopBringing } from "../production";
import { deleteRoad } from "../roads";
import {
    deleteProblem, deleteStructure, FlatStorage, Housing, type Liquid, LiquidTank, Market, modelNamed, orderProblem, orderVehicle, Parking, renameStructure, type SeasonalStep, setFilter, Sprinkler, Structure, SupplyStore, type WorkerKind,
} from "../structures";
import type { Surface } from "../terrain";
import { clearPlants, restorePlants, undoPlant } from "../vegetation";
import type { TillageCategory, Treatment } from "../vehicles";
import { dismiss, hire, hireProblem, workers } from "../workers";
import { setWanted } from "../workers/seasonal";
import { Weather, type WeatherKind } from "../weather";
import { buildingOf } from "./building";
import { debug } from "./debug";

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

/** Do something with a field of the player's own, which may have been taken away since. */
function own(world: World, id: number, act: (field: Field) => unknown): string | null {
    const field = fieldById(world, id);
    if (!field || field.owner) return field ? "That field isn't yours" : GONE;
    act(field);
    return null;
}

function withContract(world: World, id: number, act: (contract: Contract) => string | null): string | null {
    const contract = contractOf(world, id);
    return contract ? act(contract) : "That contract is no longer there";
}

/** What takes a field out of the queue for each kind of work. */
const CANCEL = { sow: cancelSowing, till: cancelTilling, treat: cancelTreatment, bale: cancelBaling, mow: cancelMowing, irrigate: cancelIrrigation };

export const COMMANDS = {
    // Time.
    /** Stop time or have it go on; the other of the two when it isn't said which. */
    pause(world: World, { on }: { on?: boolean }) {
        const clock = world.resource(Clock);
        clock.paused = on ?? !clock.paused;
        return null;
    },
    speed(world: World, { speed }: { speed: Speed }) {
        Object.assign(world.resource(Clock), { speed, paused: false });
        return null;
    },

    // The map.
    /** Have a map made in place of the one there is; what isn't said stays as it was. */
    newMap(world: World, { choice }: { choice: Partial<MapChoice> }) {
        makeMap(world, choice);
        return null;
    },

    // The ground, while a terrain tool is held down on it.
    shapeGround(world: World, stroke: Parameters<typeof shapeGround>[1]) {
        shapeGround(world, stroke);
        return null;
    },
    endShaping(world: World) {
        endShaping(world);
        return null;
    },

    /** Weather of a kind for some days in place of the map's own, or none at all: for measuring and for who looks for a mistake. */
    forceWeather(world: World, { on, forced }: { on: boolean; forced: { kind: WeatherKind; from: number; days: number } | null }) {
        const weather = world.resource(Weather);
        Object.assign(weather, { on, forced });
        weather.version++;
        return null;
    },

    /** For whoever is looking for a mistake: see ./debug. */
    debug,

    // Field work.
    harvest: (world: World, { field }: { field: number }) => attempt(harvestProblem(world, field), () => startHarvest(world, field)),
    mow: (world: World, { field }: { field: number }) => attempt(mowingProblem(world, field), () => startMowing(world, field)),
    bale: (world: World, { field }: { field: number }) => attempt(baleProblem(world, field), () => startBaling(world, field)),
    irrigate: (world: World, { field }: { field: number }) => attempt(irrigateProblem(world, field), () => startIrrigation(world, field)),
    sow: (world: World, { field, crop }: { field: number; crop: Crop }) => attempt(sowProblem(world, field, crop), () => startSowing(world, field, crop)),
    till: (world: World, { field, tool }: { field: number; tool: TillageCategory }) => attempt(tillProblem(world, field, tool), () => startTilling(world, field, tool)),
    treat: (world: World, { field, treatment }: { field: number; treatment: Treatment }) => attempt(treatProblem(world, field, treatment), () => startTreatment(world, field, treatment)),
    /** Take a field out of the queue for a kind of work that waits for machines. */
    cancelWork(world: World, { field, work }: { field: number; work: keyof typeof CANCEL }) {
        CANCEL[work](world, field);
        return null;
    },
    /** Have another machine help with work that is being done on a field, named by what does it. */
    sendHelp(world: World, { field, machine }: { field: number; machine: string }) {
        const work = world.resource(FieldWorks).find((w) => w.machine === machine && w.crew(world, field).length > 0);
        return work ? attempt(work.helpProblem(world, field), () => work.sendHelp(world, field)) : "That work is done";
    },
    renameField(world: World, { field, name }: { field: number; name: string }) {
        renameField(world, field, name);
        return null;
    },
    removeField: (world: World, { field }: { field: number }) => own(world, field, () => deleteField(world, field)),
    /** Clear the crop off a field. */
    clearCrop: (world: World, { field }: { field: number }) => own(world, field, () => setCrop(world, field, null)),
    /** Plough up grass for good. */
    ploughUp: (world: World, { field }: { field: number }) => attempt(ploughUpProblem(world, field), () => ploughUp(world, field)),
    /** Throw away the bales on a field, so it can be worked. */
    clearBales: (world: World, { field }: { field: number }) =>
        own(world, field, () => {
            clearBales(world, field);
            world.resource(Fields).version++;
        }),
    /** Have the soil of a piece of land sampled. */
    sample: (world: World, { plot }: { plot: number }) => attempt(sampleProblem(world, plot), () => takeSample(world, plot)),

    // Land and auctions.
    buyPlot: (world: World, { plot }: { plot: number }) => attempt(landProblem(world, plot), () => buyPlot(world, plot)),
    /** The player has been shown the land of a new game. */
    landSeen(world: World) {
        world.resource(Land).fresh = false;
        return null;
    },
    /** Say whether the player will be at the auction that was announced. */
    attend(world: World, { going }: { going: boolean }) {
        attend(world, going);
        return null;
    },
    /** Bid what is asked. The player says how much that was, as a neighbour may have been first. */
    bid(world: World, { amount }: { amount: number }) {
        const { live } = world.resource(Auctions);
        if (!live || live.over) return "The auction is over";
        return askedPrice(live) === amount ? attempt(bidProblem(world, live), () => playerBid(world)) : "Someone else was first";
    },
    /** Pay for the land won at the auction, without a loan. */
    payAuction(world: World) {
        const { owed } = world.resource(Auctions);
        return owed ? attempt(shortage(world, owed.amount), () => settleAuction(world)) : "It is paid for";
    },
    leaveAuction(world: World) {
        if (!mayLeave(world)) return "You can't leave yet";
        leaveAuction(world);
        return null;
    },
    /** Have an auction stand still while nobody can bid, or go on. */
    holdAuction(world: World, { on }: { on: boolean }) {
        world.resource(Auctions).held = on;
        return null;
    },
    auctionNewsRead(world: World) {
        const state = world.resource(Auctions);
        state.news = "";
        state.version++;
        return null;
    },

    // The plan, and what is being built.
    /** Build what a tool made, or plan it while the plan is open. */
    build: (world: World, { drawn }: { drawn: Drawn }) => layDown(world, drawn) || null,
    /** Clear the plants around a point, or plan to. What one `sweep` of the brush clears is planned as one thing. */
    clearPlants(world: World, { at: point, radius, sweep }: { at: Point2; radius: number; sweep: number }) {
        world.resource(Intake).gesture = sweep;
        clearPlants(world, point, radius);
        return null;
    },
    /** Let the plants that were cleared grow back. */
    restorePlants(world: World) {
        restorePlants(world);
        return null;
    },
    /** Take back the last plant, if nothing else was planned since. */
    undoPlant(world: World) {
        const { active, items } = world.resource(Planning);
        if (!active) undoPlant(world);
        else if (items.at(-1)?.spec.kind === "plant") undoPlan(world);
        return null;
    },
    /** Open the plan or close it. What is in it stays. */
    openPlan(world: World, { open }: { open: boolean }) {
        setPlanning(world, open);
        return null;
    },
    /** Take back the last thing drawn into the plan. */
    undoPlan(world: World) {
        undoPlan(world);
        return null;
    },
    /** Take things out of the plan. */
    unplan(world: World, { items }: { items: number[] }) {
        removeItems(world, world.resource(Planning).items.filter(({ id }) => items.includes(id)));
        return null;
    },
    discardPlan(world: World) {
        discardPlan(world);
        return null;
    },
    /** Pay for all that is planned, and start building it. */
    confirmPlan: (world: World) => attempt(world.resource(Planning).active ? confirmProblem(world) : "The plan is closed", () => confirmPlan(world)),
    /** Stop building something, and get back what isn't done. */
    cancelProject(world: World, { project }: { project: number }) {
        if (!world.resource(Planning).projects.some(({ id }) => id === project)) return "It is finished";
        cancelProject(world, project);
        return null;
    },

    // Rotations.
    rotate(world: World, { fields, steps }: { fields: number[]; steps: Step[] }) {
        assignRotation(world, fields, createRotation(world, steps).id);
        return null;
    },
    /** Have fields follow a rotation there is, or none with 0. */
    assignRotation(world: World, { fields, rotation }: { fields: number[]; rotation: number }) {
        assignRotation(world, fields, rotation);
        return null;
    },
    /** Go on with another step of a field's rotation, or leave out what is next. */
    chooseStep: (world: World, { field, step }: { field: number; step: number }) => own(world, field, (field) => chooseStep(world, field, step)),
    skipStep: (world: World, { field }: { field: number }) => own(world, field, (field) => skipStep(world, field)),
    /** Make a rotation without any steps. It comes last. */
    newRotation(world: World) {
        createRotation(world);
        return null;
    },
    removeRotation(world: World, { rotation }: { rotation: number }) {
        deleteRotation(world, rotation);
        return null;
    },
    renameRotation(world: World, { rotation, name }: { rotation: number; name: string }) {
        renameRotation(world, rotation, name);
        return null;
    },
    addStep(world: World, { rotation, step }: { rotation: number; step: Step }) {
        addStep(world, rotation, step);
        return null;
    },
    removeStep(world: World, { rotation, at }: { rotation: number; at: number }) {
        removeStep(world, rotation, at);
        return null;
    },
    moveStepUp(world: World, { rotation, at }: { rotation: number; at: number }) {
        moveStepUp(world, rotation, at);
        return null;
    },
    /** What a rotation has done for its crops besides. */
    setCare(world: World, { rotation, care, on }: { rotation: number; care: "fertilize" | "herbicide" | "irrigate" | "bale"; on: boolean }) {
        if (care === "bale") setBaling(world, rotation, on);
        else setCare(world, rotation, care, on);
        return null;
    },

    // Contracts.
    acceptContract: (world: World, { contract }: { contract: number }) => withContract(world, contract, (c) => attempt(acceptProblem(world, c), () => acceptContract(world, contract))),
    startContract: (world: World, { contract, way }: { contract: number; way: Way }) =>
        withContract(world, contract, (c) => (isFieldContract(c) ? attempt(startProblem(world, c, way), () => startWork(world, c, way)) : "There is no work on a field to it")),
    giveUpContract: (world: World, { contract }: { contract: number }) => withContract(world, contract, () => attempt(null, () => giveUp(world, contract))),
    /** The player has seen the offers there are, or read the news. */
    offersSeen(world: World) {
        lookedAt(world);
        return null;
    },
    contractNewsRead(world: World) {
        world.resource(Contracts).news = "";
        return null;
    },

    // Money and goods.
    /** Sell an amount: 0 for no more, Infinity for all there is. To the first market there is, if none is named. */
    sell(world: World, { market = markets(world)[0]?.id, good, amount }: { market?: number; good: MarketGood; amount: number }) {
        return market === undefined ? "There is no market" : at(world, market, Market, (to) => setSellOrder(world, to, good, amount));
    },
    /** Change how hard the game is, as far as it is said. */
    setDifficulty(world: World, { change }: { change: Partial<DifficultyChoice> }) {
        setDifficulty(world, change);
        return null;
    },
    payOff: (world: World, { loan }: { loan: number }) => attempt(payOffProblem(world, loan), () => payOff(world, loan)),
    borrow,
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

    // Buildings.
    /** Buy a machine, for a bay or for any that suits it. */
    order(world: World, { model, bay }: { model: string; bay: Bay | null }) {
        const Model = modelNamed(model);
        if (!bay) return attempt(orderProblem(world, Model), () => orderVehicle(world, Model));
        return at(world, bay.parking, Parking, (parking) => attempt(orderProblem(world, Model, { parking, bay: bay.bay }), () => orderVehicle(world, Model, { parking, bay: bay.bay })));
    },
    demolish: (world: World, { building }: { building: number }) => attempt(deleteProblem(world, building), () => deleteStructure(world, building)),
    renameBuilding(world: World, { building, name }: { building: number; name: string }) {
        renameStructure(world, building, name);
        return null;
    },
    /** Which models a bay is for, by name, or null for any. */
    setFilter: (world: World, { parking, bay, models }: { parking: number; bay: number; models: string[] | null }) =>
        at(world, parking, Parking, (kept) => (bay in kept.filters && kept.filterable(bay) ? setFilter(world, { parking: kept, bay }, models && new Set(models)) : GONE)),
    /** How many compartments a flat grain storage is divided in. */
    divideStorage: (world: World, { storage, count }: { storage: number; count: number }) =>
        at(world, storage, FlatStorage, (hall) => (hall.compartments.length === count ? null : attempt(divideProblem(world, hall, count), () => divideStorage(world, hall, count)))),
    /** Which grain one of its compartments is for, or null for the first that arrives. */
    reserveCompartment: (world: World, { storage, compartment, grain }: { storage: number; compartment: number; grain: Grain | null }) =>
        at(world, storage, FlatStorage, ({ compartments }) => {
            const chosen = compartments[compartment];
            return chosen ? attempt(reserveProblem(chosen, grain), () => reserveCompartment(world, chosen, grain)) : GONE;
        }),
    switchProduction: (world: World, { building, on }: { building: number; on: boolean }) => at(world, building, Production, (mill) => setSwitched(world, mill, on)),
    /** Have a good brought to a mill or the like, or to a barn with animals, whenever there is room. */
    keepSupplied: (world: World, { building, good, on }: { building: number; good: Good; on: boolean }) =>
        at(world, building, Structure, (to) => (to instanceof Production ? setSupplied(world, to, good, on) : to instanceof AnimalBarn ? setBrought(world, to, good, on) : GONE)),
    /** Have a good brought to a mill or the like once, until it is full; or no more of it. */
    bring: (world: World, { building, good, on }: { building: number; good: Good; on: boolean }) =>
        at(world, building, Production, (mill) => (on ? attempt(bringProblem(world, mill, good), () => bring(world, mill, good)) : stopBringing(world, mill, good))),
    setSeedGrain: (world: World, { building, grain }: { building: number; grain: Grain }) => at(world, building, SeedPlant, (plant) => setTakes(world, plant, grain)),
    switchSprinkler: (world: World, { building, on }: { building: number; on: boolean }) => at(world, building, Sprinkler, (sprinkler) => switchSprinkler(world, sprinkler, on)),

    // Animals.
    buyAnimals: (world: World, { barn, count }: { barn: number; count: number }) => at(world, barn, AnimalBarn, (into) => attempt(animalProblem(world, into, count), () => buyAnimals(world, into, count))),
    /** Have animals taken to a market, or sell them where they stand for less. */
    sendAnimals: (world: World, { barn, count }: { barn: number; count: number }) => at(world, barn, AnimalBarn, (from) => attempt(sendProblem(world, from, count), () => sendToMarket(world, from, count))),
    sellAnimals: (world: World, { barn, count }: { barn: number; count: number }) => at(world, barn, AnimalBarn, (from) => attempt(null, () => sellAtOnce(world, from, count))),
    /** Take animals that wait to be sold back among the others. */
    keepAnimals: (world: World, { barn, count }: { barn: number; count: number }) => at(world, barn, AnimalBarn, (from) => attempt(null, () => keepBack(world, from, count))),

    // Roads, areas, hedges and fences.
    removeRoad(world: World, { road }: { road: number }) {
        deleteRoad(world, road);
        return null;
    },
    removeArea(world: World, { area }: { area: number }) {
        deleteArea(world, area);
        return null;
    },
    renameArea(world: World, { area, name }: { area: number; name: string }) {
        renameArea(world, area, name);
        return null;
    },
    /** Lay another surface on an area, or plan to. */
    resurface(world: World, { area, surface }: { area: number; surface: Surface }) {
        planSurface(world, area, surface);
        return null;
    },
    removeBarrier(world: World, { barrier }: { barrier: number }) {
        deleteBarrier(world, barrier);
        return null;
    },
    removeGate(world: World, { gate }: { gate: number }) {
        deleteGate(world, gate);
        return null;
    },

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
