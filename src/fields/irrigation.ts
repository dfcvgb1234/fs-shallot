import type { Plugin, World } from "@dylanebert/shallot";
import { notAllowed } from "../contracts/state";
import { today } from "../economy/clock";
import { isIdle, nearest } from "../hitching";
import { Intake } from "../planning/intake";
import { finished, type Structure, StructuresPlugin, WaterPump, WaterTank } from "../structures";
import { Terrain } from "../terrain";
import { Tractor, Trailer, type Vehicle, VehicleJobs, Vehicles, VehiclesPlugin, WaterTanker } from "../vehicles";
import { moistureOf, water } from "../weather/moisture";
import { freeDrivers } from "../workers";
import { CROP_TYPES, type Field, Fields, FieldsPlugin, lookAt, polygonArea } from ".";
import { Baling } from "./baling";
import { crewStatus, wholeField } from "./crew";
import { Harvest, harvestStatus } from "./harvest";
import { drawWatering } from "./irrigation-view";
import { Mowing } from "./mowing";
import { beingSown, sowingWaits, workedOn } from "./sowing";
import { sprinklingStep } from "./sprinkling";
import { Tilling } from "./tillage";
import { pickTractor, sendTractor, shelveJobs, stepJobs, type TractorJob, type TractorWork } from "./tractor-work";
import { treating, treatingWaits } from "./treatment";

/**
 * Watering a crop that is short of water: a tractor pulls a water tanker over the field, and fills it at a water tank or
 * a pump whenever it is empty. The other way is ./sprinkling. Driving over the crop does it no harm, as with a sprayer.
 *
 * How much goes on: a dry spell takes 3 to 4 mm a day out of the soil under a grown crop, and to come out of one a field
 * needs about 30 mm, which last it a week or more: a third of what usual soil holds. Out of doors that is 30 L for each
 * m², or 300,000 L a hectare: 20 tankers full. Here a liter does the work of 30, as everything on a farm goes faster than
 * it would, and a pass is 1 L a m²: 10,000 L a hectare. A tanker of 16,000 L does 1.6 ha, so a field of 3 ha takes two loads.
 */

/** mm of water a pass gives the soil, and liters that go on a m² for it. */
export const PASS = 30;
export const PASS_RATE = 1;
/** How wet the soil may be at most to be watered: more would only run off. */
export const ENOUGH = 0.45;
/** Liters there have to be in a water tank for a trip to it. */
const WORTH_GOING = 2000;

type WaterJob = TractorJob<WaterTanker>;

/** A field to be watered once a tanker is free. */
interface WaterOrder {
    field: number;
    /** ordered by a rotation, to be done with machines and workers that nothing else needs */
    spare: boolean;
}

export const Irrigating = { create: () => ({ jobs: [] as WaterJob[], waiting: [] as WaterOrder[], terrainVersion: -1 }) };

const fieldOf = (world: World, id: number) => world.resource(Fields).list.find((f) => f.id === id);
const standing = ({ crop, growth, bareSince }: Field) => crop !== null && growth !== null && bareSince === null;

export interface WaterStatus {
    state: "none" | "waiting" | "fetching" | "travelling" | "working" | "returning";
    progress: number;
}

/** What the tanker sent to a field is doing, or whether the field waits for one. */
export function irrigationStatus(world: World, id: number): WaterStatus {
    const { jobs, waiting } = world.resource(Irrigating);
    const field = fieldOf(world, id);
    const ours = jobs.filter((j) => j.field === id && j.sown === field?.sown);
    const job = ours.find((j) => !j.cleared);
    if (job) return crewStatus([job]) as WaterStatus;
    if (waiting.some((order) => order.field === id)) return { state: "waiting", progress: 0 };
    return ours.length ? { state: "returning", progress: 1 } : { state: "none", progress: 0 };
}

/** What keeps others off a field while a tanker is on its way to it or at it, or null. One that only waits for a tanker keeps nobody. */
export function irrigating(world: World, id: number): string | null {
    const { state } = irrigationStatus(world, id);
    return state === "fetching" || state === "travelling" || state === "working" ? "It is being watered" : null;
}

/** Finished places to fill a tanker at, with or without water in them. */
const waterPlaces = (world: World): readonly (WaterTank | WaterPump)[] => finished(world, isWaterTankOrWaterPump);
const isWaterTankOrWaterPump = (s: Structure): s is WaterTank | WaterPump => s instanceof WaterTank || s instanceof WaterPump;

/** Which machine is missing to water fields, or null: in a stamp, and in full. One out working only makes a field wait. */
function missingMachine(world: World): { short: string; full: string } | null {
    const { list } = world.resource(Vehicles);
    const tankers = list.filter((v) => v instanceof WaterTanker);
    if (!tankers.length) return { short: "No water tanker", full: "Buy a water tanker in the shop" };
    if (list.some((t) => t instanceof Tractor && tankers.some((v) => t.canTow(v)))) return null;
    return { short: "No tractor", full: `Buy a tractor ${list.some((v) => v instanceof Tractor) ? "strong enough " : ""}to pull the water tanker` };
}

/** What is missing to water fields, a place to fill up included, or null. */
export function missingToIrrigate(world: World): { short: string; full: string } | null {
    if (world.resource(Intake).sandbox) return null;
    return missingMachine(world) ?? (waterPlaces(world).length ? null : { short: "No water", full: "There is nowhere to fill the water tanker: build a water tank, or a water pump beside a lake or river" });
}

/** Whether there is a tanker and a tractor for it, busy or not. */
export const canIrrigate = (world: World): boolean => missingMachine(world) === null;

/** What mowing and baling keep a tanker from on a field of grass, or null. */
const makingHay = (world: World, { id, growth, straw }: Field): string | null => (growth?.sward ? (straw ? "Bale its hay first" : workedOn(world, id)) : null);

/** Why a field can't be watered now, or null. */
export function irrigateProblem(world: World, id: number): string | null {
    const field = fieldOf(world, id);
    if (!field) return "No such field";
    const barred = notAllowed(world, field, "water");
    if (barred) return barred;
    const level = moistureOf(world, field);
    if (level === null) return "Without weather nothing dries out";
    if (irrigationStatus(world, id).state === "waiting") return "It waits for a water tanker already";
    if (!standing(field)) return "There is no crop to water";
    const busy = irrigating(world, id) ?? treating(world, id) ?? (beingSown(world, id) ? "Still being sown" : harvestStatus(world, id).state === "none" ? null : "It is being harvested");
    if (busy) return busy;
    const hay = makingHay(world, field);
    if (hay) return hay;
    if (lookAt(field.growth!, today(world)).ripeness >= 0.5) return "The crop ripens and needs no more water";
    if (level > ENOUGH) return "The soil has water enough for now";
    return missingToIrrigate(world)?.full ?? null;
}

/**
 * Have a field watered as soon as a tanker is free: with `spare` one that no other work needs. In the sandbox, without the
 * machines for it, it simply is.
 */
export function startIrrigation(world: World, id: number, spare = false): boolean {
    if (irrigateProblem(world, id)) return false;
    const field = fieldOf(world, id)!;
    if (canIrrigate(world)) {
        world.resource(Irrigating).waiting.push({ field: id, spare });
        dispatch(world);
    } else water(world, field, PASS);
    world.resource(Fields).version++;
    return true;
}

/** Take back the order to water a field that still waits for a tanker. */
export function cancelIrrigation(world: World, id: number): void {
    const state = world.resource(Irrigating);
    if (!state.waiting.some((order) => order.field === id)) return;
    state.waiting = state.waiting.filter((order) => order.field !== id);
    world.resource(Fields).version++;
}

/** Whether a tractor can go without keeping it or its driver from sowing, soil work, crop care, baling, a harvest or hauling. */
function isSpare(world: World, tractor: Vehicle): boolean {
    if (sowingWaits(world) || treatingWaits(world) || world.resource(Tilling).waiting.length || world.resource(Mowing).waiting.length || world.resource(Baling).waiting.length) return false;
    const now = today(world);
    const ripe = world.resource(Fields).list.some((f) => !f.owner && standing(f) && !f.growth!.sward && f.growth!.ripe <= now);
    if (!ripe && !world.resource(Harvest).jobs.some((job) => !job.done)) return true;
    // One worker stays to haul the grain and, if a trailer is to do it, a tractor.
    if (isIdle(tractor) && freeDrivers(world) <= 1) return false;
    const { list } = world.resource(Vehicles);
    return !list.some((v) => v instanceof Trailer) || list.filter((v) => v instanceof Tractor && isIdle(v)).length > 1;
}

/** Send tankers to the fields that wait, first come first served. */
function dispatch(world: World): void {
    const state = world.resource(Irrigating);
    for (const order of [...state.waiting]) {
        const field = fieldOf(world, order.field);
        const level = field && standing(field) ? moistureOf(world, field) : null;
        // It was cleared, or it has rained meanwhile, or the crop is past it.
        if (!field || level === null || level > ENOUGH || lookAt(field.growth!, today(world)).ripeness >= 0.5) {
            cancelIrrigation(world, order.field);
            continue;
        }
        if (treating(world, order.field) || beingSown(world, order.field) || makingHay(world, field)) continue;
        const machine = pickTractor(world, field, state.jobs, (v): v is WaterTanker => v instanceof WaterTanker);
        if (!machine) return;
        if (order.spare && !isSpare(world, machine.vehicle)) continue;
        state.waiting = state.waiting.filter((o) => o !== order);
        machine.tool.cropHeight = CROP_TYPES[field.crop!].height * lookAt(field.growth!, today(world)).height;
        state.jobs = sendTractor(world, WORK, state.jobs, field, machine, wholeField(world, field, machine));
        world.resource(Fields).version++;
    }
}

const WORK: TractorWork<WaterTanker> = {
    verb: () => "Water",
    task: (_, { name }) => `Watering ${name}`,
    passed: (world, _, field, area) => void water(world, field, PASS, area / polygonArea(field.points)),
    finish: (world) => void world.resource(Fields).version++,
    supply: {
        tank: (tool) => ({
            capacity: tool.tank,
            get level() {
                return tool.water;
            },
            set level(liters: number) {
                tool.water = liters;
            },
        }),
        used: (world) => (world.resource(Intake).sandbox ? 0 : PASS_RATE),
        find: (world, { vehicle }) => nearest(waterPlaces(world).filter((place) => place instanceof WaterPump || place.stockOf("water") >= WORTH_GOING), vehicle.position),
        take: (_, dock, __, amount) => (dock instanceof WaterTank ? dock.takeOut("water", amount) : amount),
        none(world) {
            const tanks = waterPlaces(world).filter((place) => place instanceof WaterTank);
            if (!tanks.length) return "There is nowhere to fill the water tanker: build a water tank, or a water pump beside a lake or river";
            return tanks.every((tank) => tank.unpaid) ? "The water tank is empty, and there is no money to fill it" : "The water tank is empty: it fills up by itself. A water pump beside a lake or river never runs out";
        },
    },
};

/** Move the watering along: called after each stretch of driving. */
export function irrigationStep(world: World, seconds = 0): void {
    const state = world.resource(Irrigating);
    const terrain = world.resource(Terrain);
    if (state.terrainVersion !== terrain.version) {
        // A new map: everyone starts again from where they are kept.
        state.terrainVersion = terrain.version;
        shelveJobs(world, state.jobs);
        Object.assign(state, { jobs: [], waiting: [] });
    }
    if (state.waiting.length) dispatch(world);
    state.jobs = stepJobs(world, WORK, state.jobs, seconds);
}

export const IrrigationPlugin: Plugin = {
    name: "Irrigation",
    dependencies: [FieldsPlugin, StructuresPlugin, VehiclesPlugin],
    initialize(world) {
        world.resource(VehicleJobs).push(irrigationStep);
        drawWatering(world, []);
    },
    systems: [
        { name: "Irrigation/Sprinkle", update: sprinklingStep },
        { name: "Irrigation/Draw", update: (world) => drawWatering(world, world.resource(Irrigating).jobs) },
    ],
};
