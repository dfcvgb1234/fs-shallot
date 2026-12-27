import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { balesOn } from "../bales";
import { Clock, MONTH, today } from "../economy/clock";
import { haulBales } from "../haul/bales";
import { Intake } from "../planning/intake";
import { Structures, VehicleBarn } from "../structures";
import { HayShelter } from "../structures/farm";
import { CROP, CUT, DEFAULT_SETTINGS, Ground, type Heightmap, RESOLUTION, STRAW, Terrain } from "../terrain";
import { DiscMower, MediumBaler, SelfLoadingBaleTrailer, TrackedTractor, type Vehicle, Vehicles } from "../vehicles";
import { Moisture, setWeather, water, Weather } from "../weather";
import { createField, type Field, growCrops, plant, setCrop, sowing, standingRipe, syncCover } from ".";
import { attention, plansText, runRotations } from "./automation";
import { baleProblem, baleStep, baleStatus, startBaling } from "./baling";
import { countCells } from "./cover";
import type { Lane } from "./field-work";
import { irrigateProblem, Irrigating } from "./irrigation";
import { harvestProblem } from "./harvest";
import { cancelMowing, hayYield, Mowing, mowingOn, mowingProblem, mowingStatus, mowStep, MowWork, rowOf, startMowing } from "./mowing";
import { addStep, assignRotation, createRotation } from "./rotation";
import { fieldBusy } from "./sowing";
import { endSward, ploughUpProblem } from "./sward";
import { tillProblem } from "./tillage";
import { treatProblem } from "./treatment";

const MAY = 4.5;

interface Farm {
    world: World;
    field: Field;
    until(done: () => boolean, limit?: number): void;
}

/** Grass ready to cut on flat ground, and machines in their barns. */
async function onFarm(machines: Vehicle[], check: (farm: Farm) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), waterDistance: new Float32Array(RESOLUTION * RESOLUTION).fill(300), min: 5, max: 5 } as unknown as Heightmap;
        world.resource(Terrain).map = map;
        world.resource(Ground).cover.reset(1024);
        to(world, MAY);
        const barns: VehicleBarn[] = [];
        machines.forEach((vehicle, i) => {
            if (i % 2 === 0) {
                const barn = Object.assign(new VehicleBarn(), { id: 1000 + i, position: [-60 * (barns.length + 1), 0], construction: null });
                world.resource(Structures).list.push(barn);
                barns.push(barn);
            }
            const barn = barns.at(-1)!;
            const bay = (i % 2) * 2;
            Object.assign(vehicle, { id: i + 1, home: { parking: barn.id, bay } });
            const { at, heading } = barn.bayPose(bay);
            vehicle.place(at, heading);
            world.resource(Vehicles).list.push(vehicle);
        });
        const field = createField(world, [[0, 60], [80, 60], [80, 110], [0, 110]]);
        setCrop(world, field.id, "grass");
        syncCover(world, map);
        const step = () => {
            for (const vehicle of world.resource(Vehicles).list) vehicle.advance(0.1);
            mowStep(world, 0.1);
            baleStep(world, 0.1);
            haulBales(world, 0.1);
        };
        step();
        check({
            world,
            field,
            until(done, limit = 2000) {
                for (let seconds = 0; !done(); seconds += 0.1) {
                    if (seconds > limit) throw new Error(`still waiting: ${machines.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
                    step();
                }
            },
        });
    } finally {
        app.dispose();
    }
}
const to = (world: World, month: number) => (world.resource(Clock).elapsed += (month - today(world)) * MONTH);
const cells = (world: World, field: Field, bit: number) => countCells(world.resource(Ground).cover, field, bit).set;

test("grass is mown, lies in rows, is baled as hay and brought in, and grows again to be cut once more", () => {
    const [tractor, mower, baler, trailer] = [new TrackedTractor(), new DiscMower(), new MediumBaler(), new SelfLoadingBaleTrailer()];
    return onFarm([tractor, mower, baler, trailer], ({ world, field, until }) => {
        const shelter = Object.assign(new HayShelter(), { id: 2000, position: [140, 0], construction: null });
        world.resource(Structures).list.push(shelter);
        const expected = 4000 * hayYield(field, today(world));
        expect(mowingProblem(world, field.id)).toBeNull();
        expect(mowingStatus(world, field.id)).toEqual({ state: "none" });
        expect(startMowing(world, field.id)).toBe(true);
        expect(mowingStatus(world, field.id).state).toBe("fetching");
        until(() => mowingStatus(world, field.id).state === "mowing" && cells(world, field, STRAW) > 100);
        expect(cells(world, field, CUT)).toBeGreaterThan(cells(world, field, STRAW));
        expect([mowingProblem(world, field.id), fieldBusy(world, field.id), mower.task]).toEqual(["Its grass is being mown", "Its grass is being mown", "Mowing Field 1"]);
        until(() => mowingStatus(world, field.id).state === "returning");
        // All of it is cut, and stands again, short, with a row for every two lanes.
        const [job] = world.resource(Mowing).jobs;
        expect([cells(world, field, CROP), cells(world, field, CUT)]).toEqual([4000, 0]);
        expect(field.straw!.kg).toBeCloseTo(expected, 3);
        expect(field.straw!.rows).toHaveLength(Math.ceil(job!.lanes.length / 2));
        expect(field.straw!.cells).toBe(cells(world, field, STRAW));
        expect(field.growth!.ripe).toBeCloseTo(MAY + 1.6, 6);
        expect(field.growth!.kept).toBeNull();
        expect([field.crop, field.bareSince]).toEqual(["grass", null]);
        expect(mowingProblem(world, field.id)).toBe("Bale its hay first");
        until(() => tractor.task === null);
        expect(mowingStatus(world, field.id)).toEqual({ state: "none" });

        expect(baleProblem(world, field.id)).toBeNull();
        expect(startBaling(world, field.id)).toBe(true);
        until(() => balesOn(world, field.id).length > 0);
        expect(balesOn(world, field.id)[0]).toMatchObject({ kind: "medium", good: "hay" });
        until(() => baleStatus(world, field.id).state === "none" && balesOn(world, field.id).length === 0 && trailer.task === null, 4000);
        expect([field.straw, cells(world, field, STRAW)]).toEqual([null, 0]);
        // What doesn't make a whole bale stays in the baler.
        expect(shelter.hay + baler.chamber).toBeCloseTo(expected, 3);
        expect([shelter.straw, shelter.holds("medium"), shelter.holds("medium", "hay") > 2]).toEqual([0, 0, true]);

        expect(mowingProblem(world, field.id)).toBe("Ready to cut in July");
        to(world, 6.2);
        expect(mowingProblem(world, field.id)).toBeNull();
        expect(startMowing(world, field.id)).toBe(true);
        until(() => field.straw !== null && mowingStatus(world, field.id).state === "none");
        expect(field.straw!.kg).toBeGreaterThan(expected * 0.75);
    });
}, 20_000);

test("several mowers share a field, and what they leave adds up", () =>
    onFarm([new TrackedTractor(), new DiscMower(), new TrackedTractor(), new DiscMower()], ({ world, field, until }) => {
        world.resource(Intake).sandbox = true;
        const expected = 4000 * hayYield(field, today(world));
        startMowing(world, field.id);
        expect(MowWork.crew(world, field.id)).toHaveLength(1);
        expect(MowWork.spare(world)).toBe(true);
        expect(MowWork.helpProblem(world, field.id)).toBeNull();
        expect(MowWork.sendHelp(world, field.id)).toBe(true);
        expect(MowWork.crew(world, field.id)).toHaveLength(2);
        expect(MowWork.helpProblem(world, field.id)).toBe("No other tractor and mower are free");
        until(() => mowingStatus(world, field.id).state === "none");
        expect(cells(world, field, CUT)).toBe(0);
        expect(field.straw!.kg).toBeCloseTo(expected, 3);
        expect(field.growth!.ripe).toBeGreaterThan(MAY + 1);
    }));

test("a mower doesn't start in the rain, stops in its lanes, and goes on when it is dry", () =>
    onFarm([new TrackedTractor(), new DiscMower()], ({ world, field, until }) => {
        world.resource(Weather).on = true;
        setWeather(world, "rain");
        expect(mowingProblem(world, field.id)).toBe("Too wet to mow: it is raining");
        expect(startMowing(world, field.id)).toBe(false);
        setWeather(world, "clear");
        expect(startMowing(world, field.id)).toBe(true);
        until(() => cells(world, field, CUT) > 200);
        setWeather(world, "rain");
        until(() => world.resource(Vehicles).list[0]!.speed === 0);
        const cut = cells(world, field, CUT);
        expect(mowingStatus(world, field.id).state).toBe("waiting");
        let left = 300;
        until(() => left-- === 0);
        expect(cells(world, field, CUT)).toBe(cut);
        setWeather(world, "cloudy");
        until(() => mowingStatus(world, field.id).state === "none");
        expect(field.straw!.kg).toBeGreaterThan(0);
    }));

test("why grass can't be mown is said, with what to do about it", () =>
    onFarm([], ({ world, field }) => {
        const problem = () => mowingProblem(world, field.id);
        expect(problem()).toBe("Buy a mower in the shop");
        world.resource(Vehicles).list.push(Object.assign(new DiscMower(), { id: 50 }));
        expect(problem()).toBe("Buy a tractor strong enough to drive the mower");
        // An order waits for a tractor that is out, and can be taken back.
        world.resource(Vehicles).list.push(Object.assign(new TrackedTractor(), { id: 51, task: "Working elsewhere" }));
        expect(startMowing(world, field.id)).toBe(true);
        expect([mowingStatus(world, field.id).state, problem(), mowingOn(world, field.id)]).toEqual(["ordered", "Its grass waits to be mown", "Its grass waits to be mown"]);
        cancelMowing(world, field.id);
        expect(problem()).toBeNull();
        plant(world, field.id, "grass", sowing("grass", MAY - 1, 0.4));
        expect(problem()).toMatch(/^Ready to cut in /);
        expect(harvestProblem(world, field.id)).toBe("A combine doesn't cut grass");
        plant(world, field.id, "wheat", standingRipe("wheat", MAY));
        expect(problem()).toBe("No grass grows on it");
        field.owner = 2;
        expect(problem()).toBe("It isn't your field");
        expect(mowingProblem(world, 99)).toBe("No such field");
    }));

test("an order that comes too late in the year is dropped, and says so", () =>
    onFarm([], ({ world, field }) => {
        world.resource(Vehicles).list.push(Object.assign(new DiscMower(), { id: 50 }), Object.assign(new TrackedTractor(), { id: 51, task: "Working elsewhere" }));
        field.growth!.sward!.since = 2;
        startMowing(world, field.id);
        to(world, 9.1);
        growCrops(world);
        mowStep(world);
        expect(mowingStatus(world, field.id).state).toBe("none");
        expect(field.note).toStartWith("It wasn't mown in time");
    }));

test("fertilizer goes to one cut, and the next can have its own", () =>
    onFarm([new TrackedTractor(), new DiscMower()], ({ world, field, until }) => {
        const plain = field.growth!.yield;
        field.fertilized = "liquid";
        field.growth!.yield *= 1.2;
        field.growth!.weeds = 0.4;
        startMowing(world, field.id);
        until(() => field.straw !== null && field.growth!.ripe > MAY + 1);
        expect(field.fertilized).toBeNull();
        expect(field.growth!.yield).toBeLessThan(plain * 1.2);
        expect(field.growth!.weeds).toBeCloseTo(0.2, 6);
        expect(treatProblem(world, field.id, "liquid")).toBe("Bale its hay first");
    }));

test("mowing and watering keep off each other, and hay isn't watered", () =>
    onFarm([new TrackedTractor(), new DiscMower()], ({ world, field }) => {
        world.resource(Weather).on = true;
        setWeather(world, "clear");
        water(world, field, 0);
        world.resource(Moisture).get(field.id)!.level = 0.1;
        const { jobs } = world.resource(Irrigating);
        jobs.push({ field: field.id, sown: field.sown, cleared: false, stage: "fetching", total: 1, worked: 0, whole: 1, lanes: [], cutter: { workWidth: 1, reach: 0 } } as never);
        expect([mowingProblem(world, field.id), ploughUpProblem(world, field.id)]).toEqual(["It is being watered", "It is being watered"]);
        jobs.length = 0;
        world.resource(Intake).sandbox = true;
        expect(irrigateProblem(world, field.id)).toBeNull();
        startMowing(world, field.id);
        expect(irrigateProblem(world, field.id)).toBe("Its grass is being mown");
        world.resource(Mowing).jobs.length = 0;
        field.straw = { kg: 100, cells: 10, rows: [] };
        expect(irrigateProblem(world, field.id)).toBe("Bale its hay first");
    }));

test("grass that is given up is stubble, and can be worked", () =>
    onFarm([], ({ world, field }) => {
        expect(tillProblem(world, field.id, "plough")).toBe("Already growing grass");
        expect(ploughUpProblem(world, field.id)).toMatch(/plough/i);
        field.straw = { kg: 100, cells: 10, rows: [] };
        endSward(world, field);
        expect([field.soil, field.straw, field.previous, cells(world, field, CUT)]).toEqual(["stubble", null, "grass", 4000]);
        expect(fieldBusy(world, field.id)).toBeNull();
        expect(ploughUpProblem(world, field.id)).toBe("No grass grows on it");
    }));

test("two lanes make one row between them, and the last alone one along it", () => {
    const lanes: Lane[] = [
        { start: [0, 0], end: [0, 50], across: 0 },
        { start: [3, 54], end: [3, -2], across: 3 },
        { start: [6, 0], end: [6, 50], across: 6 },
    ];
    expect(rowOf(lanes, 0)).toEqual({ start: [1.5, -2], end: [1.5, 54], across: 1.5 });
    expect(rowOf(lanes, 1)).toMatchObject({ start: [1.5, 54], end: [1.5, -2], across: 1.5 });
    expect(rowOf(lanes, 2)).toBe(lanes[2]!);
});

/** A rotation of some steps on the farm's field. */
function follow(world: World, field: Field, steps: Parameters<typeof addStep>[2][]): void {
    const { id } = createRotation(world);
    for (const step of steps) addStep(world, id, step);
    assignRotation(world, [field.id], id);
}

test("grass alone in a rotation stays from year to year, and is mown whenever it is ready", () =>
    onFarm([new TrackedTractor(), new DiscMower()], ({ world, field, until }) => {
        follow(world, field, ["grass"]);
        const { sown } = field;
        runRotations(world);
        expect(mowingStatus(world, field.id).state).toBe("fetching");
        until(() => mowingStatus(world, field.id).state === "none");
        // Hay lies on it and there is no baler: it says so.
        runRotations(world);
        expect(attention(world, field)).toEqual({ short: "No baler", full: "Buy a baler in the shop" });
        field.straw = null;
        for (let month = 5; month < 30; month += 0.25) {
            to(world, month);
            growCrops(world);
            runRotations(world);
            until(() => mowingStatus(world, field.id).state === "none");
            field.straw = null;
        }
        expect([field.sown, field.crop, field.bareSince]).toEqual([sown, "grass", null]);
        expect(field.growth!.sward!.until).toBeGreaterThan(24);
    }), 30_000);

test("grass before another crop is given up when its season is over, not before its last cut", () =>
    onFarm([new TrackedTractor(), new DiscMower()], ({ world, field, until }) => {
        follow(world, field, ["grass", "barley"]);
        const cuts: number[] = [];
        for (let month = MAY; month < 11 && field.bareSince === null; month += 0.1) {
            to(world, month);
            growCrops(world);
            runRotations(world);
            if (mowingStatus(world, field.id).state === "none") continue;
            cuts.push(month);
            until(() => mowingStatus(world, field.id).state === "none");
            field.straw = null;
        }
        expect(cuts).toHaveLength(3);
        expect([field.soil, field.previous]).toEqual(["stubble", "grass"]);
        expect(plansText(world, field)).toBe("Barley in March, year 2");
    }), 30_000);

test("a missing mower is a stamp on the field once its grass is ready", () =>
    onFarm([], ({ world, field }) => {
        follow(world, field, ["grass"]);
        expect(attention(world, field)).toEqual({ short: "No mower", full: "Buy a mower in the shop" });
        plant(world, field.id, "grass", sowing("grass", MAY - 1, 0.4));
        expect(attention(world, field)).toBeNull();
    }));
