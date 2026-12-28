import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock, MONTH, nextMonth, today } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { type Crop, CROPS, createField, deleteField, type Field, Fields, setCrop } from "../src/fields";
import { attention, runRotations, skipStep } from "../src/fields/automation";
import { countCells } from "../src/fields/cover";
import { Harvest, harvestStatus, startHarvest } from "../src/fields/harvest";
import { addStep, assignRotation, createRotation, deleteRotation, FALLOW_GAIN, FALLOW_MONTHS, nextStep, removeStep, REPEAT_LOSS } from "../src/fields/rotation";
import { expectedYield, Sowing, sowStatus } from "../src/fields/sowing";
import { missingToTill, tillStatus } from "../src/fields/tillage";
import { GamePlugin } from "../src/game";
import { seedOf } from "../src/goods";
import { buyVehicle, type SeedSilo, type Silo, type VehicleBarn } from "../src/structures";
import { CUT, DEFAULT_SETTINGS, Ground, PRESETS, regenerate } from "../src/terrain";
import { CombineHarvester, GrainTruck, SmallSeedDrill, SmallCultivator, TILLAGE_GAIN, UtilityTractor, Vehicles } from "../src/vehicles";
import { withoutWeather } from "../src/weather";
import { placeBarnNear, placeNear, placeSpaceNear, placeSupplies } from "./structures-helpers";
import { restDrawing } from "./picture";

// Fields that follow rotations, in the full game: nothing here sows, and what is harvested by hand says so.
// Run by path: `bun test ./tests/rotation.node.ts`.
setDefaultTimeout(TIMEOUT.node * 3);
let app: Awaited<ReturnType<typeof openGpuApp>>;
let barn: VehicleBarn;
let combine: CombineHarvester;
let fields: Field[];
let seed: SeedSilo;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    restDrawing(app.world);
    withoutWeather(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Let game time pass, ten seconds of it a frame. Returns whether what was waited for came. */
function pass(seconds: number, until: () => boolean = () => false): boolean {
    const clock = app.world.resource(Clock);
    const end = clock.elapsed + seconds;
    while (clock.elapsed < end - 1e-6) {
        if (until()) return true;
        clock.skip = Math.min(10, end - clock.elapsed);
        app.world.step(1 / 60);
    }
    return until();
}

/** Jump to the start of a month, at once: nothing is driving. */
function goTo(month: number): void {
    const clock = app.world.resource(Clock);
    clock.elapsed += (nextMonth(today(app.world), month) - today(app.world)) * MONTH + 1;
    app.world.step(1 / 60);
}

const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);
const all = (list: readonly Field[], crop: Crop) => list.every((f) => f.crop === crop);
const month = () => Math.floor(today(app.world)) % 12;
const cut = (field: Field) => {
    const { set, total } = countCells(app.world.resource(Ground).cover, field, CUT);
    return set / total;
};

test("fields that share a rotation are sown, harvested and sown again with nobody doing a thing", () => {
    const { world } = app;
    world.resource(Money).balance = 1_000_000;
    fields = [-1, 0, 1].map((i) => createField(world, [[-25 + i * 55, -25], [25 + i * 55, -25], [25 + i * 55, 25], [-25 + i * 55, 25]]));
    world.step(1 / 60);
    barn = placeBarnNear(world, [0, 0], 110);
    const { id } = createRotation(world, ["rye", "barley"]);
    assignRotation(world, fields.map((f) => f.id), id);
    expect(fields.map((f) => nextStep(world, f))).toEqual(["barley", "barley", "barley"]);
    expect(attention(world, fields[0]!)).toBeNull();
    goTo(2);
    expect(attention(world, fields[0]!)?.short).toBe("No seed drill");
    buyVehicle(world, barn, SmallSeedDrill);
    buyVehicle(world, barn, UtilityTractor);
    expect(attention(world, fields[0]!)?.short).toBe("No seed silo");
    seed = placeSupplies<SeedSilo>(world, "seed-silo", {}, [0, 0], barn, 110);
    expect(attention(world, fields[0]!)).toEqual({ short: "No barley seed", full: "There is no barley seed on the farm: buy some at a seed silo" });
    // Enough of everything for all there is to come.
    for (const crop of CROPS) seed.putIn(seedOf(crop), 1000);
    expect(attention(world, fields[0]!)).toBeNull();
    combine = buyVehicle(world, barn, CombineHarvester) as CombineHarvester;
    buyVehicle(world, barn, GrainTruck);
    const silos = [0, 1, 2].map(() => placeNear(world, "silo", [0, 0], barn, 110) as Silo);

    expect(pass(MONTH * 2, () => all(fields, "barley") && idle())).toBe(true);
    expect(month()).toBeLessThanOrEqual(4);
    expect(fields.map((f) => nextStep(world, f))).toEqual(["rye", "rye", "rye"]);
    goTo(6);
    // The combine takes them one after the other without going home in between.
    let trips = 0;
    let out = false;
    const harvested = pass(MONTH * 2, () => {
        const now = combine.task !== null;
        if (now && !out) trips++;
        out = now;
        return fields.every((f) => harvestStatus(world, f.id).state === "done") && idle();
    });
    expect(harvested).toBe(true);
    expect(trips).toBe(1);
    for (const field of fields) expect(cut(field)).toBeGreaterThan(0.995);
    expect(silos.map((s) => s.grain > 1000 && s.crop).filter(Boolean)).toEqual(["barley"]);

    // Stubble is worked as soon as there is something to do it with.
    pass(20);
    expect(fields.map((f) => f.soil)).toEqual(["stubble", "stubble", "stubble"]);
    expect(missingToTill(world, fields[0]!)).toContain("Buy a plough");
    expect(attention(world, fields[0]!)?.short).toBe("No soil tool");
    buyVehicle(world, placeSpaceNear(world, [0, 0], 120), SmallCultivator);
    expect(pass(MONTH * 2, () => fields.every((f) => f.soil === "worked") && idle())).toBe(true);
    expect(attention(world, fields[0]!)).toBeNull();
    expect(fields.map((f) => f.workedBy)).toEqual(["cultivator", "cultivator", "cultivator"]);
    for (const { id } of fields) expect(tillStatus(world, id).state).toBe("none");
    goTo(8);
    expect(pass(MONTH * 2, () => all(fields, "rye") && idle())).toBe(true);
    expect(fields.map((f) => f.previous)).toEqual(["barley", "barley", "barley"]);
    // The soil is the next crop's from here on.
    expect(fields.map((f) => f.workedBy)).toEqual([null, null, null]);
    goTo(6);
    // The stubble is turned under as soon as the combine is off it.
    expect(pass(MONTH * 2, () => fields.every((f) => f.previous === "rye" && f.workedBy === "cultivator") && idle())).toBe(true);
    expect(silos.map((s) => s.grain > 1000 && s.crop).filter(Boolean).sort()).toEqual(["barley", "rye"]);
    expect(fields.map((f) => nextStep(world, f))).toEqual(["barley", "barley", "barley"]);
});

test("a changed rotation reaches its fields, and takes back orders for what was next", () => {
    const { world } = app;
    // Only one is left to its rotation from here on.
    assignRotation(world, [fields[1]!.id, fields[2]!.id], 0);
    const [field] = fields;
    const id = field!.rotation;
    // Without a drill at hand the order waits.
    const drill = world.resource(Vehicles).list.find((v) => v instanceof SmallSeedDrill)!;
    const { home } = drill;
    drill.home = null;
    const [had, stored] = [world.resource(Money).balance, seed.total];
    goTo(2);
    pass(10, () => sowStatus(world, field!.id).state === "waiting");
    expect(world.resource(Sowing).waiting.map((o) => o.crop)).toEqual(["barley"]);
    expect([world.resource(Money).balance, seed.total]).toEqual([had, stored]);
    addStep(world, id, "oats");
    removeStep(world, id, 1);
    expect(nextStep(world, field!)).toBe("oats");
    pass(10);
    expect(world.resource(Sowing).waiting.map((o) => o.crop)).toEqual(["oats"]);

    // A season with no machine to sow it is let go, with no seed used.
    goTo(4);
    pass(10);
    expect(world.resource(Sowing).waiting).toEqual([]);
    expect([world.resource(Money).balance, seed.total]).toEqual([had, stored]);
    expect(nextStep(world, field!)).toBe("rye");
    expect(field!.note).toContain("in time");
    drill.home = home;
    deleteRotation(world, id);
    expect(field!.rotation).toBe(0);
});

test("one crop left out waits for the season after, and a rest is waited for", () => {
    const { world } = app;
    const field = fields[0]!;
    goTo(8);
    const { id } = createRotation(world, ["wheat"]);
    assignRotation(world, [field.id], id);
    skipStep(world, field);
    pass(MONTH * 0.1);
    expect(world.resource(Sowing).waiting).toEqual([]);
    expect(field.crop).not.toBe("wheat");
    goTo(8);
    expect(pass(MONTH * 2, () => field.crop === "wheat" && idle())).toBe(true);

    // After itself it gives less; after a year of rest, more.
    const past = { previous: field.previous, bareSince: field.bareSince };
    Object.assign(field, { previous: null, bareSince: today(world), soil: "worked", workedBy: null });
    const plain = expectedYield(world, field.id, "wheat");
    Object.assign(field, past);
    expect(expectedYield(world, field.id, "wheat") / plain).toBeCloseTo(1 - REPEAT_LOSS, 6);
    addStep(world, id, "fallow");
    addStep(world, id, "wheat");
    expect(nextStep(world, field)).toBe("fallow");
    goTo(7);
    expect(pass(MONTH * 2, () => field.bareSince !== null && field.workedBy === "cultivator" && idle())).toBe(true);
    const bare = field.bareSince!;
    expect(pass(MONTH * 3, () => nextStep(world, field) !== "fallow")).toBe(false);
    expect(pass(MONTH * 11, () => field.bareSince === null)).toBe(true);
    expect(field.growth!.sown - bare).toBeGreaterThanOrEqual(FALLOW_MONTHS);
    expect(field.growth!.yield / plain).toBeCloseTo((1 + FALLOW_GAIN) * (1 + TILLAGE_GAIN.cultivator), 6);
    pass(MONTH, idle);
    assignRotation(world, [field.id], 0);
});

test("a combine whose field is ploughed under goes home, and can be sent out again on the way", () => {
    const { world } = app;
    const [, a, b] = fields as [Field, Field, Field];
    for (const { id } of fields) setCrop(world, id, null);
    setCrop(world, a.id, "wheat");
    world.step(1 / 60);
    expect(startHarvest(world, a.id)).toBe(true);
    pass(300, () => harvestStatus(world, a.id).state === "harvesting");
    setCrop(world, a.id, null);
    world.step(1 / 60);
    expect(world.resource(Harvest).homebound).toEqual([combine]);
    expect(pass(600, idle)).toBe(true);
    expect(barn.contains(...combine.position)).toBe(true);

    setCrop(world, a.id, "wheat");
    world.step(1 / 60);
    startHarvest(world, a.id);
    pass(300, () => harvestStatus(world, a.id).state === "harvesting");
    setCrop(world, a.id, null);
    setCrop(world, b.id, "rye");
    world.step(1 / 60);
    expect(startHarvest(world, b.id)).toBe(true);
    expect(world.resource(Harvest).homebound).toEqual([]);
    expect(pass(MONTH, () => harvestStatus(world, b.id).state === "done" && idle())).toBe(true);
    expect(cut(b)).toBeGreaterThan(0.995);
});

test("a field sown again doesn't stop its last combine from cutting the next one", () => {
    const { world } = app;
    const [, a, b] = fields as [Field, Field, Field];
    setCrop(world, a.id, null);
    setCrop(world, a.id, "wheat");
    setCrop(world, b.id, null);
    setCrop(world, b.id, "wheat");
    world.step(1 / 60);
    startHarvest(world, a.id);
    expect(pass(MONTH, () => harvestStatus(world, a.id).state === "done" && idle())).toBe(true);
    startHarvest(world, b.id);
    pass(400, () => harvestStatus(world, b.id).state === "harvesting");
    setCrop(world, a.id, "rye");
    expect(pass(MONTH, () => harvestStatus(world, b.id).state === "done" && idle())).toBe(true);
    expect(cut(b)).toBeGreaterThan(0.995);
});

test("hundreds of fields take little time to look after", () => {
    const { world } = app;
    for (const { id } of [...world.resource(Fields).list]) deleteField(world, id);
    for (let i = 0; i < 300; i++) {
        const [x, z] = [(i % 20) * 60 - 600, Math.floor(i / 20) * 60 - 450];
        createField(world, [[x, z], [x + 50, z], [x + 50, z + 50], [x, z + 50]]);
    }
    const { list } = world.resource(Fields);
    goTo(11);
    assignRotation(world, list.map((f) => f.id), 1);
    goTo(2);
    runRotations(world);
    expect(world.resource(Sowing).waiting.length).toBeGreaterThan(100);
    const start = performance.now();
    for (let i = 0; i < 20; i++) runRotations(world);
    const each = (performance.now() - start) / 20;
    console.info(`300 fields looked after in ${each.toFixed(2)} ms`);
    for (const field of list) setCrop(world, field.id, "wheat");
    const ripe = performance.now();
    runRotations(world);
    console.info(`300 ripe fields in ${(performance.now() - ripe).toFixed(2)} ms`);
    expect(each).toBeLessThan(20);
});
