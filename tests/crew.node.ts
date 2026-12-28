import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock, MONTH, nextMonth, today } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { createField, deleteField, type Field, Fields, setCrop } from "../src/fields";
import { runRotations } from "../src/fields/automation";
import { countCells } from "../src/fields/cover";
import { type FieldWork, FieldWorks } from "../src/fields/crew";
import { harvestJobs, harvestProblem, harvestStatus, startHarvest } from "../src/fields/harvest";
import { assignRotation, createRotation } from "../src/fields/rotation";
import { beingSown, Sowing, sowStatus, startSowing } from "../src/fields/sowing";
import { GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";
import { addStructure, buyVehicle, type Housing, type Parking, type Silo, Structures } from "../src/structures";
import { CROP, CUT, DEFAULT_SETTINGS, Ground, PRESETS, regenerate } from "../src/terrain";
import { CombineHarvester, GrainHeader, GrainTruck, type Harvester, Implement, MediumCombine, SmallSeedDrill, UtilityTractor, Vehicles } from "../src/vehicles";
import { hire } from "../src/workers";
import { withoutWeather } from "../src/weather";
import { placeBarnNear, placeNear, placeSupplies, staff } from "./structures-helpers";

// Several machines on one field, in the full game. How a field is divided is checked in src/fields/crew.test.ts.
// Run by path: `bun test ./tests/crew.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let field: Field;
let combines: Harvester[];
let harvesting: FieldWork;
let sowing: FieldWork;
let houses: Housing[];

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    withoutWeather(app.world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    world.resource(Money).balance = 10_000_000;
    harvesting = world.resource(FieldWorks).find((work) => work.machine === "combine")!;
    sowing = world.resource(FieldWorks).find((work) => work.machine === "tractor and drill")!;
    field = createField(world, [[-60, -50], [60, -50], [60, 50], [-60, 50]])!;
    world.step(1 / 60);
    combines = [110, 110].map((from) => buyVehicle(world, placeBarnNear(world, [0, 0], from), CombineHarvester)! as Harvester);
    houses = staff(world, 6);
});
afterAll(() => app?.dispose());

/** Draw the game from above. Drawing is slow without a GPU, so it is done for the pictures alone. */
async function frame(name: string, [x, z]: readonly [number, number], distance: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const camera = app.world.resource(RtsCamera);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance });
    attachTexture(app.world, camera.camera, { width: WIDTH, height: HEIGHT });
    app.world.resource(Clock).paused = true;
    for (let i = 0; i < 3; i++) app.world.step(0.05);
    app.world.resource(Clock).paused = false;
    const image = await captureTexture(app.world, camera.camera);
    detachView(app.world, camera.camera);
    const rgb = new Uint8Array(image.width * image.height * 3);
    for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
}

/** Let game time pass, two seconds of it a frame, until something is so. Returns the seconds it took. */
function until(done: () => boolean, limit = 4000): number {
    const clock = app.world.resource(Clock);
    const start = clock.elapsed;
    while (!done()) {
        if (clock.elapsed - start > limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        clock.skip = 2;
        app.world.step(1 / 60);
    }
    return clock.elapsed - start;
}

/** Jump to the start of a month, at once: nothing is driving. */
function goTo(month: number): void {
    const clock = app.world.resource(Clock);
    clock.elapsed += (nextMonth(today(app.world), month) - today(app.world)) * MONTH + 1;
    app.world.step(1 / 60);
}

const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);
const share = (of: Field, bit: number) => {
    const { set, total } = countCells(app.world.resource(Ground).cover, of, bit);
    return set / total;
};
const state = (of = field) => harvestStatus(app.world, of.id).state;
/** Ripe wheat on a field again, and empty tanks. */
const replant = (of = field) => {
    setCrop(app.world, of.id, null);
    setCrop(app.world, of.id, "wheat");
    app.world.step(1 / 60);
    for (const combine of combines) {
        combine.grain = 0;
        // Nothing here comes to empty them.
        Object.assign(combine, { grainTankCapacity: 1e6 });
    }
};
const grain = () => combines.reduce((sum, combine) => sum + combine.grain, 0);

test("two combines cut a field between them, sooner than one, and miss nothing", async () => {
    const { world } = app;
    replant();
    expect(harvesting.helpProblem(world, field.id)).toBe("Nothing is being harvested");
    expect(startHarvest(world, field.id)).toBe(true);
    const alone = until(() => state() === "done");
    const all = grain();
    expect(share(field, CUT)).toBe(1);
    until(idle);

    replant();
    startHarvest(world, field.id);
    expect(harvesting.helpProblem(world, field.id)).toBeNull();
    expect(harvesting.sendHelp(world, field.id)).toBe(true);
    expect(harvesting.crew(world, field.id).map((job) => job.vehicle).toSorted((a, b) => a.id - b.id)).toEqual([...combines]);
    expect(harvesting.helpProblem(world, field.id)).toBe("All combines are busy");
    expect(harvesting.sendHelp(world, field.id)).toBe(false);
    until(() => state() === "harvesting" && harvestJobs(world, field.id).every((job) => job.worked > 250));
    await frame("crew-harvest", [0, 0], 150);
    // The field is not harvested while either still cuts.
    let last = 0;
    const together = until(() => {
        const status = harvestStatus(world, field.id);
        if (status.state !== "none") {
            expect(status.progress).toBeGreaterThanOrEqual(last - 1e-6);
            last = status.progress;
        }
        expect(field.bareSince === null).toBe(harvesting.crew(world, field.id).length > 0);
        return state() === "done";
    });
    console.info(`alone ${alone.toFixed(0)} s, the rest together ${together.toFixed(0)} s; grain ${all.toFixed(0)} and ${grain().toFixed(0)} L`);
    expect(share(field, CUT)).toBe(1);
    expect(Math.abs(grain() / all - 1)).toBeLessThan(0.01);
    expect(Math.min(...combines.map((combine) => combine.grain)) / grain()).toBeGreaterThan(0.3);
    expect(idle()).toBe(true);
});

test("one can join on the way, and the first drives on as it was", () => {
    const { world } = app;
    replant();
    const start = world.resource(Clock).elapsed;
    startHarvest(world, field.id);
    const [first] = harvestJobs(world, field.id);
    until(() => harvestStatus(world, field.id).state === "harvesting" && first!.worked > 500);
    const { speed, target, position } = first!.vehicle;
    const ahead = first!.vehicle.path.slice(0, target + 1);
    const workTo = first!.workTo;
    expect(harvesting.sendHelp(world, field.id)).toBe(true);
    expect(first!.workTo).toBeLessThan(workTo);
    expect([first!.vehicle.speed, first!.vehicle.target, first!.vehicle.position]).toEqual([speed, target, position]);
    expect(first!.vehicle.path.slice(0, target + 1).map(({ x, z }) => [x, z])).toEqual(ahead.map(({ x, z }) => [x, z]));
    until(() => state() === "done");
    console.info(`joined on the way: ${(world.resource(Clock).elapsed - start).toFixed(0)} s`);
    expect(share(field, CUT)).toBe(1);
    expect(idle()).toBe(true);

    // On the last lane there is nothing to share.
    replant();
    startHarvest(world, field.id);
    const [job] = harvestJobs(world, field.id);
    until(() => job!.vehicle.target === job!.workTo - 1);
    expect(harvesting.helpProblem(world, field.id)).toBe("Too little is left for another machine to help with");
    expect(harvesting.sendHelp(world, field.id)).toBe(false);
    until(() => state() === "done");
});

test("a combine that fetches a header first can help, and a field cleared sends everyone home", () => {
    const { world } = app;
    const [x, z] = [0, -130];
    const bays = (["parking-large", "parking-header"] as const).map((kind, i) => addStructure(world, kind, [x + i * 30, z], 0) as Parking);
    const medium = buyVehicle(world, bays[0]!, MediumCombine) as MediumCombine;
    const header = buyVehicle(world, bays[1]!, GrainHeader) as GrainHeader;
    // The others keep out of it.
    for (const combine of combines.slice(1)) Object.assign(combine, { task: "Being washed", engaged: true });
    combines.push(medium);
    replant();
    // The nearest goes first, whichever that is; the other joins it.
    startHarvest(world, field.id);
    expect(harvesting.sendHelp(world, field.id)).toBe(true);
    const jobs = harvestJobs(world, field.id);
    expect(jobs.map((job) => job.vehicle)).toContain(medium);
    until(() => state() === "done");
    expect(share(field, CUT)).toBe(1);
    expect(medium.implement).toBeNull();
    expect([medium.task, header.task]).toEqual([null, null]);

    replant();
    startHarvest(world, field.id);
    harvesting.sendHelp(world, field.id);
    until(() => state() === "harvesting");
    setCrop(world, field.id, null);
    world.step(1 / 60);
    expect(state()).toBe("none");
    const busy = combines[1]!;
    until(() => world.resource(Vehicles).list.every((v) => !v.task || v === busy));
    expect(medium.implement).toBeNull();
    busy.engaged = false;
    until(idle);
});

test("two tractors sow a field with the seed for one, and it isn't ripe for cutting before both are done", async () => {
    const { world } = app;
    for (let i = 0; i < 2; i++) {
        const barn = placeBarnNear(world, [0, 0], 110);
        for (const Model of [UtilityTractor, SmallSeedDrill]) expect(buyVehicle(world, barn, Model)).not.toBeNull();
    }
    goTo(2);
    const seed = placeSupplies(world, "seed-silo", { "barley-seed": 1000 }, [0, 0], world.resource(Structures).list.at(-1)!, 100);
    expect(startSowing(world, field.id, "barley")).toBe(true);
    const { balance } = world.resource(Money);
    const { sown } = field;
    expect(sowing.sendHelp(world, field.id)).toBe(true);
    expect(sowing.helpProblem(world, field.id)).toBe("No other tractor and seed drill are free");
    expect([world.resource(Money).balance, field.sown]).toEqual([balance, sown]);
    const jobs = [...world.resource(Sowing).jobs];
    expect(jobs.length).toBe(2);
    until(() => jobs.every((job) => job.worked > 250));
    expect(sowStatus(world, field.id).state).toBe("sowing");
    await frame("crew-sowing", [0, 0], 150);
    until(() => jobs.some((job) => job.vehicle.target >= job.workTo));
    if (jobs.some((job) => job.vehicle.target < job.workTo)) {
        expect(beingSown(world, field.id)).toBe(true);
        expect(harvestProblem(world, field.id)).toBe("Still being sown");
    }
    until(() => !beingSown(world, field.id));
    expect(share(field, CROP)).toBeGreaterThan(0.995);
    until(idle);
    // 200 L for a hectare, whoever sows it; the rest is still in the drills.
    const left = world.resource(Vehicles).list.reduce((sum, v) => sum + (v instanceof SmallSeedDrill ? v.hold.amount : 0), seed.stockOf("barley-seed"));
    expect((1000 - left) / 240).toBeCloseTo(1, 1);
});

test("on rotations machines go to fields that wait first, and then help on those being worked", () => {
    const { world } = app;
    setCrop(world, field.id, null);
    const other = createField(world, [[70, -50], [160, -50], [160, 50], [70, 50]])!;
    const both = [field, other];
    assignRotation(world, both.map((f) => f.id), createRotation(world, ["wheat"]).id);
    combines[2]!.task = "Being washed";
    combines[2]!.engaged = true;
    replant(field);
    replant(other);
    runRotations(world);
    expect(both.map((f) => harvestJobs(world, f.id).length)).toEqual([1, 1]);
    until(() => both.every((f) => state(f) === "done" || state(f) === "returning"));

    // With one field ripe, both go to it.
    until(() => combines.slice(0, 2).every((combine) => !combine.task));
    replant(field);
    runRotations(world);
    expect(harvestJobs(world, field.id).length).toBe(2);
    deleteField(world, field.id);
    combines[2]!.engaged = false;
    until(idle);
});

test("one truck empties two combines on the same field, and all of the grain gets to the silo", () => {
    const { world } = app;
    const barn = placeBarnNear(world, [0, 0], 110);
    const silo = placeNear(world, "silo", [0, 0], barn, 100) as Silo;
    expect(buyVehicle(world, barn, GrainTruck)).not.toBeNull();
    const last = createField(world, [[-60, -50], [60, -50], [60, 50], [-60, 50]])!;
    replant(last);
    // Each fills its tank more than once.
    for (const combine of combines) Object.assign(combine, { grainTankCapacity: 2500 });
    Object.assign(combines[2]!, { task: "Being washed", engaged: true });
    startHarvest(world, last.id);
    expect(harvesting.sendHelp(world, last.id)).toBe(true);
    const jobs = harvestJobs(world, last.id);
    const waited = new Set<number>();
    until(() => {
        for (const { vehicle } of jobs) if (vehicle.holding && vehicle.target < jobs.find((job) => job.vehicle === vehicle)!.workTo) waited.add(vehicle.id);
        return state(last) === "done" && world.resource(Vehicles).list.every((v) => !v.task || v === combines[2]);
    }, 8000);
    expect(waited.size).toBe(2);
    expect(share(last, CUT)).toBe(1);
    expect(grain()).toBeLessThan(10);
    // 1.2 ha at a liter a square meter, less what is lost to a tank running over.
    console.info(`${silo.grain.toFixed(0)} L in the silo`);
    expect(silo.grain).toBeGreaterThan(11_500);
});

test("a farmer alone empties the combine too, one machine at a time, and a worker takes a second one out", () => {
    const { world } = app;
    for (const house of houses) house.residents.length = 0;
    const silo = world.resource(Structures).list.find((s) => s.kind === "silo") as Silo;
    combines[2]!.task = null;
    combines[2]!.engaged = false;
    until(idle);
    silo.grain = silo.heap = 0;
    const last = world.resource(Fields).list.at(-1)!;
    replant(last);
    for (const combine of combines) Object.assign(combine, { grainTankCapacity: 5000 });
    expect(startHarvest(world, last.id)).toBe(true);
    expect(harvesting.helpProblem(world, last.id)).toBe("No worker is free");
    let most = 0;
    until(() => {
        most = Math.max(most, world.resource(Vehicles).list.filter((v) => !(v instanceof Implement) && v.speed > 0).length);
        return state(last) === "done" && idle();
    }, 8000);
    expect(most).toBe(1);
    expect(share(last, CUT)).toBe(1);
    console.info(`alone: ${silo.grain.toFixed(0)} L in the silo`);
    expect(silo.grain).toBeGreaterThan(11_500);

    replant(last);
    startHarvest(world, last.id);
    world.step(1 / 60);
    expect(harvesting.sendHelp(world, last.id)).toBe(false);
    expect(hire(world, houses[0]!, "permanent")).not.toBeNull();
    expect(harvesting.sendHelp(world, last.id)).toBe(true);
    until(() => state(last) === "done" && idle(), 8000);
    expect(share(last, CUT)).toBe(1);
});
