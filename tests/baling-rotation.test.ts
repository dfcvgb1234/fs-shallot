import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { balesOn, clearBales } from "../src/bales";
import { Clock, MONTH } from "../src/economy/clock";
import { createField, deleteField, type Field, setCrop } from "../src/fields";
import { attention } from "../src/fields/automation";
import { baleStatus, Baling, cancelBaling, startBaling } from "../src/fields/baling";
import { Harvest } from "../src/fields/harvest";
import { assignRotation, createRotation, setBaling } from "../src/fields/rotation";
import { tillProblem } from "../src/fields/tillage";
import { BaleHaul, collectStatus } from "../src/haul/bales";
import { buyVehicle, deleteStructure, HayShelter, type VehicleBarn } from "../src/structures";
import { CombineHarvester, GrainTruck, MediumBaler, SelfLoadingBaleTrailer, SmallCultivator, TrackedTractor, UtilityTractor, Vehicles } from "../src/vehicles";
import { activeSteps } from "../src/workers/seasonal";
import { placeBarnNear, placeNear, placeSpaceNear, staff } from "../src/sim/places";
import { type Farm, openFarm } from "./farm";

// Straw on fields that follow a rotation, and what goes wrong on the way.
// Run by path: `bun test ./tests/baling-rotation.test.ts`.
setDefaultTimeout(TIMEOUT.node * 3);
let sim: Farm;
let barn: VehicleBarn;
let field: Field;
let shelter: HayShelter;
let loader: SelfLoadingBaleTrailer;
let rotation = 0;

beforeAll(async () => {
    sim = await openFarm({ money: 1_000_000 });
    const { world } = sim;
    staff(world, 6);
    field = createField(world, [[-35, -25], [35, -25], [35, 25], [-35, 25]]);
    world.step(1 / 60);
    barn = placeBarnNear(world, [0, 0], 110);
    for (const Model of [UtilityTractor, CombineHarvester, GrainTruck]) buyVehicle(world, barn, Model);
    for (const Model of [TrackedTractor, SmallCultivator, MediumBaler]) buyVehicle(world, placeSpaceNear(world, [0, 0], 120), Model);
    loader = buyVehicle(world, placeSpaceNear(world, [0, 0], 120), SelfLoadingBaleTrailer) as SelfLoadingBaleTrailer;
    placeNear(world, "silo", [0, 0], barn, 110);
    shelter = placeNear(world, "hay-shelter", [0, 0], barn, 110) as HayShelter;
});
afterAll(() => sim?.dispose());

/** Let game time pass, a second of it a frame, until something is so. */
const until = (done: () => boolean, limit = MONTH * 2) => sim.until(done, { limit });

/** Jump to a time of the year at once. */
const goTo = (month: number) => sim.goTo(month);

const idle = () => sim.idle;
/** Have a ripe crop stand on the field, and its rotation cut it. */
const reap = () => {
    ripe();
    until(() => field.soil === "stubble");
};
const ripe = () => {
    setCrop(sim.world, field.id, null);
    setCrop(sim.world, field.id, "barley");
    sim.world.step(1 / 60);
};

test("a rotation has the straw baled and brought in before the soil is worked, if it says so", () => {
    const { world } = sim;
    goTo(6);
    ({ id: rotation } = createRotation(world, ["barley", "rye"]));
    assignRotation(world, [field.id], rotation);
    reap();
    until(() => field.soil === "worked" && idle());
    // Off to begin with: turned under.
    expect([field.straw, shelter.straw, field.note]).toEqual([null, 0, ""]);

    setBaling(world, rotation, true);
    goTo(6);
    reap();
    const seen = new Set<string>();
    const { kg } = field.straw!;
    until(() => {
        const { state } = baleStatus(world, field.id);
        if (state !== "none") seen.add(state);
        if (balesOn(world, field.id).length) {
            seen.add(collectStatus(world, field.id).state);
            expect(field.soil).toBe("stubble");
            expect(activeSteps(world)).toContain("harvesting");
        }
        return field.soil === "worked" && idle();
    });
    for (const state of ["working", "returning", "travelling", "collecting"]) expect(seen).toContain(state);
    expect(field.note).toBe("");
    expect(kg - shelter.straw).toBeLessThan(250);
    expect(shelter.straw).toBeGreaterThan(kg * 0.7);
});

test("without a shelter, or without time, it goes on and says why", () => {
    const { world } = sim;
    const had = shelter.straw;
    // Nobody can fetch the bales, and rye has to be sown by the end of October.
    goTo(6);
    reap();
    until(() => baleStatus(world, field.id).state === "working");
    const { home } = loader;
    loader.home = null;
    until(idle);
    const left = balesOn(world, field.id).length;
    expect(left).toBeGreaterThan(2);
    expect(attention(world, field)).toBeNull();
    goTo(9);
    until(() => balesOn(world, field.id).length > 0, 10);
    expect(field.soil).toBe("stubble");
    world.resource(Clock).elapsed += MONTH * 0.7;
    until(() => balesOn(world, field.id).length === 0, 20);
    expect(field.note).toContain("cleared away");
    expect(shelter.straw).toBe(had);
    loader.home = home;
    until(idle);

    deleteStructure(world, shelter.id);
    goTo(6);
    reap();
    until(() => field.soil === "worked" && idle());
    expect(field.note).toBe("Its straw wasn't baled: build a hay shelter to keep the bales in");
    expect(balesOn(world, field.id)).toEqual([]);
});

test("bales wait on the field while the shelter is full, and go in as soon as there is room", () => {
    const { world } = sim;
    assignRotation(world, [field.id], 0);
    shelter = placeNear(world, "hay-shelter", [0, 0], barn, 110) as HayShelter;
    while (shelter.put("small"));
    goTo(6);
    assignRotation(world, [field.id], rotation);
    reap();
    until(() => baleStatus(world, field.id).state === "none" && balesOn(world, field.id).length > 0 && idle());
    expect(attention(world, field)).toEqual({ short: "Can't store bales", full: "The hay shelter is full: sell straw at a market, or build another" });
    expect(tillProblem(world, field.id, "cultivator")).toBe("Bales lie on it: collect them first");
    const lying = balesOn(world, field.id).length;
    for (const bay of shelter.bays) bay.count = 0;
    until(() => shelter.holds("medium") === lying && idle());
    expect(loader.count).toBe(0);
});

test("an order is taken back, and a field deleted at any time sends everyone home", () => {
    const { world } = sim;
    assignRotation(world, [field.id], 0);
    /** Leave the field in stubble with straw on it, cut by the combine as always. */
    const cut = () => {
        goTo(6);
        ripe();
        assignRotation(world, [field.id], rotation);
        setBaling(world, rotation, false);
        until(() => world.resource(Harvest).jobs.some((job) => job.field === field.id && !job.done));
        assignRotation(world, [field.id], 0);
        until(() => field.straw !== null && field.soil === "stubble" && idle());
    };
    cut();
    const tractors = world.resource(Vehicles).list.filter((v) => v.category === "tractor");
    const homes = tractors.map((v) => v.home);
    for (const v of tractors) v.home = null;
    expect(startBaling(world, field.id)).toBe(true);
    expect(baleStatus(world, field.id).state).toBe("waiting");
    cancelBaling(world, field.id);
    expect(baleStatus(world, field.id).state).toBe("none");
    for (const [i, v] of tractors.entries()) v.home = homes[i]!;

    expect(startBaling(world, field.id)).toBe(true);
    until(() => balesOn(world, field.id).length > 1);
    // Bales thrown away while the trailer is among them leave it nothing to do.
    until(() => loader.collecting && balesOn(world, field.id).length > 0);
    clearBales(world, field.id);
    until(idle);
    expect([loader.count, loader.armOut]).toEqual([0, 0]);

    cut();
    startBaling(world, field.id);
    until(() => balesOn(world, field.id).length > 1);
    const { id } = field;
    deleteField(world, id);
    until(idle);
    expect(balesOn(world, id)).toEqual([]);
    expect([world.resource(Baling).jobs, world.resource(BaleHaul).jobs]).toEqual([[], []]);
    for (const vehicle of world.resource(Vehicles).list) expect(vehicle.home && !vehicle.engaged).toBe(true);
});
