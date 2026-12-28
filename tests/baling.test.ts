import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { BALE_SIZES, balesOn } from "../src/bales";
import { setSellOrder } from "../src/economy/market";
import { createField, type Field, pointInPolygon, setCrop } from "../src/fields";
import { baleProblem, baleStatus, Baling, startBaling } from "../src/fields/baling";
import { countCells } from "../src/fields/cover";
import { startHarvest } from "../src/fields/harvest";
import { sowProblem } from "../src/fields/sowing";
import { tillProblem } from "../src/fields/tillage";
import { collectProblem, collectStatus, baleSaleProblem } from "../src/haul/bales";
import { buyVehicle, type HayShelter, type Market, type VehicleBarn } from "../src/structures";
import { CUT, Ground, STRAW } from "../src/terrain";
import { type Baler, CombineHarvester, FlatBaleTrailer, GrainTruck, LargeBaler, MediumBaler, removeVehicle, SelfLoadingBaleTrailer, SmallBaler, TrackedTractor, Vehicles } from "../src/vehicles";
import { placeBarnNear, placeNear, placeSpaceNear } from "../src/sim/places";
import { type Farm, openFarm } from "./farm";

// Straw from the combine to the market: rows, bales, the shelter and the sale.
// Run by path: `bun test ./tests/baling.test.ts`. With SHALLOT_CAPTURE_DIR set it draws the game too, and writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
let sim: Farm;
let field: Field;
let tractor: TrackedTractor;
let barn: VehicleBarn;
let shelter: HayShelter;

beforeAll(async () => {
    sim = await openFarm({ sandbox: true, month: 5 });
    const { world } = sim;
    field = createField(world, [[-45, -30], [45, -30], [45, 30], [-45, 30]]);
    world.step(1 / 60);
});
afterAll(() => sim?.dispose());

/** Let game time pass, a second of it a frame, until something is so. */
const until = (done: () => boolean, limit = 2500) => sim.until(done, { limit });

const idle = () => sim.idle;
const cells = (bit: number) => countCells(sim.world.resource(Ground).cover, field, bit);
/** Grow a crop and cut it. */
const harvest = (crop: "wheat" | "maize") => {
    setCrop(sim.world, field.id, null);
    setCrop(sim.world, field.id, crop);
    sim.world.step(1 / 60);
    // There is no silo here: its tank starts empty each time.
    sim.world.resource(Vehicles).list.find((v): v is CombineHarvester => v instanceof CombineHarvester)!.grain = 0;
    expect(startHarvest(sim.world, field.id)).toBe(true);
    until(() => field.soil === "stubble");
};

test("a combine leaves its straw in rows, for every crop but maize", async () => {
    const { world } = sim;
    barn = placeBarnNear(world, [0, 0], 90);
    for (const Model of [CombineHarvester, GrainTruck]) buyVehicle(world, barn, Model);
    harvest("maize");
    expect(field.straw).toBeNull();
    expect(cells(STRAW).set).toBe(0);
    until(idle);
    expect(baleProblem(world, field.id)).toBe("There is no straw on it");
    harvest("wheat");
    const straw = field.straw!;
    // About 4 t a hectare, on the strips down the middle of the lanes.
    expect(straw.kg / cells(CUT).set).toBeCloseTo(0.4, 2);
    expect(straw.cells).toBe(cells(STRAW).set);
    expect(cells(STRAW).set / cells(CUT).set).toBeGreaterThan(0.3);
    expect(cells(STRAW).set / cells(CUT).set).toBeLessThan(0.6);
    await sim.picture("straw-rows", [0, 0], 60, 0.7);
    until(idle);
    expect(baleProblem(world, field.id)).toBe("Buy a baler in the shop");
});

test("each baler takes up all the straw and leaves its own bales, all on the field and clear of each other", async () => {
    const { world } = sim;
    tractor = buyVehicle(world, placeSpaceNear(world, [0, 0]), TrackedTractor) as TrackedTractor;
    shelter = placeNear(world, "hay-shelter", [0, 0], barn) as HayShelter;
    const loader = buyVehicle(world, placeSpaceNear(world, [0, 0]), SelfLoadingBaleTrailer) as SelfLoadingBaleTrailer;
    for (const [i, Model] of [SmallBaler, MediumBaler, LargeBaler].entries()) {
        if (i > 0) harvest("wheat");
        until(idle);
        const { kg } = field.straw!;
        const baler = buyVehicle(world, placeSpaceNear(world, [0, 0]), Model) as Baler;
        expect(startBaling(world, field.id)).toBe(true);
        expect(sowProblem(world, field.id, "rye")).toBe("Its straw is being baled");
        until(() => baleStatus(world, field.id).state === "working" && field.straw!.kg < kg * 0.5);
        expect(tractor.speed).toBeLessThan(baler.workingSpeed + 0.01);
        await sim.picture(`baling-${baler.bales}`, baler.position, 26, tractor.heading + 2.5);
        await sim.picture(`baling-${baler.bales}-front`, baler.position, 26, tractor.heading + 0.7);
        let before = 1;
        until(() => {
            if (field.straw) before = cells(STRAW).set;
            return field.straw === null;
        });
        // It drove over all of it: hardly anything is left for the end to tidy.
        expect(before / cells(CUT).set).toBeLessThan(0.01);
        expect(cells(STRAW).set).toBe(0);
        const bales = balesOn(world, field.id);
        expect(bales.length * BALE_SIZES[baler.bales].mass + baler.chamber).toBeCloseTo(kg, 3);
        expect(baler.chamber).toBeLessThan(BALE_SIZES[baler.bales].mass);
        for (const [k, { kind, at }] of bales.entries()) {
            expect(kind).toBe(baler.bales);
            expect(pointInPolygon(...at, field.points)).toBe(true);
            for (const other of bales.slice(0, k)) expect(Math.hypot(other.at[0] - at[0], other.at[1] - at[1])).toBeGreaterThan(BALE_SIZES[kind].width);
        }
        expect(tillProblem(world, field.id, "plough")).toBe("Bales lie on it: collect them first");
        await sim.picture(`bales-${baler.bales}`, [0, 0], 70, 0.7);

        // The self-loading trailer comes for them by itself, once the baler is out of the way.
        const { length } = bales;
        const stored = shelter.holds(baler.bales);
        expect(collectProblem(world, baler.bales)).toBeNull();
        until(() => collectStatus(world, field.id).state === "collecting" && balesOn(world, field.id).length < length * 0.6);
        await sim.picture(`collecting-${baler.bales}`, loader.position, 24, loader.heading + 0.9);
        until(() => balesOn(world, field.id).length === 0);
        expect(sowProblem(world, field.id, "rye")).toBeNull();
        until(() => loader.tip > 0.3);
        await sim.picture(`unloading-${baler.bales}`, loader.position, 30, shelter.heading + 0.8);
        until(idle);
        expect(shelter.holds(baler.bales) - stored).toBe(length);
        expect(loader.count).toBe(0);
        expect(world.resource(Baling).jobs).toEqual([]);
        expect(baler.home !== null && !baler.engaged).toBe(true);
        removeVehicle(world, baler);
    }
});

test("a flat trailer takes bales from the shelter to a market that buys straw, for as much as was asked", async () => {
    const { world } = sim;
    const market = placeNear(world, "market", [0, 0], barn, 90) as Market;
    const before = shelter.straw;
    setSellOrder(world, market, "straw", 4_100);
    expect(baleSaleProblem(world, market, "straw")).toBe("Buy a bale trailer in the shop");
    const flat = buyVehicle(world, placeSpaceNear(world, [0, 0]), FlatBaleTrailer) as FlatBaleTrailer;
    until(() => flat.count > 6);
    await sim.picture("loading-flat", flat.position, 34, shelter.heading + 0.8);
    until(() => market.trade.straw.bought > 0);
    await sim.picture("selling", flat.position, 34, market.heading + 0.8);
    until(() => market.trade.straw.order === null && idle());
    // Whole bales, so a little over; and what was sold is gone from the shelter.
    expect(market.trade.straw.bought).toBeGreaterThanOrEqual(4_100);
    expect(market.trade.straw.bought).toBeLessThan(4_500);
    expect(before - shelter.straw).toBeCloseTo(market.trade.straw.bought, 6);
    expect(market.trade.straw.paid / market.trade.straw.bought).toBeGreaterThan(0.3);
    expect(flat.count === 0 && flat.home !== null).toBe(true);

    // Asked for all there is, it goes on until the shelter is empty.
    setSellOrder(world, market, "straw", Infinity);
    until(() => shelter.straw === 0 && idle(), 6000);
    expect(baleSaleProblem(world, market, "straw")).toBe("There are no straw bales in the hay shelter");
    expect(market.trade.straw.bought).toBeCloseTo(before, 6);
    setSellOrder(world, market, "straw", 0);
});
