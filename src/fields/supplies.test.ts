import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock, MONTH, today } from "../economy/clock";
import { Money } from "../economy/money";
import { assets } from "../economy/net-worth";
import { type Good, seedOf, worthOf } from "../goods";
import { Intake } from "../planning/intake";
import { Farmhouse, FertilizerSilo, LiquidTank, type Parking, SeedSilo, type Structure, Structures, SupplyStore, VehicleBarn } from "../structures";
import { DEFAULT_SETTINGS, Ground, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { MediumSprayer, SmallSeedDrill, SmallSprayer, SmallSpreader, TrackedTractor, type Vehicle, Vehicles } from "../vehicles";
import { hire, Workers } from "../workers";
import { createField, type Field, plant, sowing, syncCover, workSoil } from ".";
import { attention, careProblem, runDry, runRotations } from "./automation";
import type { Point2 } from "./geometry";
import { mowingProblem } from "./mowing";
import { refillProblem } from "./refill";
import { assignRotation, createRotation } from "./rotation";
import { seedNeed, Sowing, sowingWaits, sowProblem, sowStatus, sowStep, startSowing } from "./sowing";
import { partProblem } from "./supplies";
import { startTreatment, Treating, treatingWaits, treatStatus, treatStep } from "./treatment";

interface Farm {
    world: World;
    field: Field;
    /** Go to a time of the year: 2.5 is the middle of March. */
    to(month: number): void;
    put<S extends Structure>(structure: S, at: Point2, heading?: number): S;
    /** Let the machines work until something is so. */
    until(done: () => boolean, limit?: number): void;
}

/** A worked field of 120 by 80 m in March, with machines beside it, two to a barn. */
async function onFarm(machines: Vehicle[], check: (farm: Farm) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        let nextId = 1000;
        const put: Farm["put"] = (structure, at, heading = 0) => {
            Object.assign(structure, { id: nextId++, position: at, heading, construction: null });
            world.resource(Structures).list.push(structure);
            return structure;
        };
        const to = (month: number) => void (world.resource(Clock).elapsed += (month - today(world)) * MONTH);
        const barns: Parking[] = [];
        machines.forEach((vehicle, i) => {
            if (i % 2 === 0) barns.push(put(new VehicleBarn(), [-60 - 40 * barns.length, -60]));
            const barn = barns.at(-1)!;
            Object.assign(vehicle, { id: i + 1, home: { parking: barn.id, bay: i % 2 } });
            barn.bays[i % 2] = vehicle;
            const { at, heading } = barn.bayPose(i % 2);
            vehicle.place(at, heading);
            world.resource(Vehicles).list.push(vehicle);
        });
        const house = put(new Farmhouse(), [400, 400]);
        for (let i = 0; i < 2; i++) hire(world, house, "permanent")!.reckoned = Infinity;
        world.resource(Workers).version++;
        const map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), waterDistance: new Float32Array(RESOLUTION * RESOLUTION).fill(500), min: 5, max: 5 } as unknown as Heightmap;
        world.resource(Terrain).map = map;
        const field = createField(world, [[0, 0], [120, 0], [120, 80], [0, 80]]);
        world.resource(Ground).cover.reset(1024);
        syncCover(world, map);
        to(2.5);
        workSoil(world, field, "plough");
        sowStep(world, 0);
        treatStep(world, 0);
        check({
            world,
            field,
            to,
            put,
            until(done, limit = 6000) {
                for (let seconds = 0; seconds < limit; seconds += 0.1) {
                    if (done()) return;
                    for (const vehicle of world.resource(Vehicles).list) vehicle.advance(0.1);
                    sowStep(world, 0.1);
                    treatStep(world, 0.1);
                }
                throw new Error(`still waiting: ${machines.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
            },
        });
    } finally {
        app.dispose();
    }
}

const stocked = <S extends SupplyStore>(store: S, good: Good, amount: number): S => {
    expect(store.putIn(good, amount)).toBeCloseTo(amount, 6);
    return store;
};

const AREA = 9600;

test("a drill fills up at the silo, runs out, waits for more to be bought and finishes", () => {
    const drill = new SmallSeedDrill();
    return onFarm([new TrackedTractor(), drill], ({ world, field, put, until }) => {
        expect(sowProblem(world, field.id, "oats")).toBe("Build a seed silo first, to keep oat seed in");
        const silo = put(new SeedSilo(), [-40, 60], Math.PI / 2);
        expect(sowProblem(world, field.id, "oats")).toBe("There is no oat seed on the farm: buy some at a seed silo");
        stocked(silo, "oats-seed", 100);
        expect(partProblem(world, field, "oats-seed", seedNeed(world, field.id))).toBe("There is only 100 L of oat seed, enough for 49% of the field: the machine waits when it runs out");
        const { balance } = world.resource(Money);
        expect(startSowing(world, field.id, "oats")).toBe(true);
        until(() => refillProblem(world, field.id) !== null);
        expect(refillProblem(world, field.id)).toBe("There is no oat seed on the farm: buy some at a seed silo");
        expect(runDry(world, field)?.short).toBe("No oat seed");
        const { progress } = sowStatus(world, field.id) as { progress: number };
        expect(progress).toBeGreaterThan(0.3);
        expect(progress).toBeLessThan(0.65);
        stocked(silo, "oats-seed", 400);
        until(() => sowStatus(world, field.id).state === "none");
        // What is gone is on the field, or still in the drill, and nothing was paid for the work.
        expect(500 - silo.total - drill.hold.amount).toBeGreaterThan(AREA * 0.02 * 0.98);
        expect(500 - silo.total - drill.hold.amount).toBeLessThan(AREA * 0.02 * 1.02);
        expect(drill.hold.amount).toBeLessThan(25);
        expect(world.resource(Money).balance).toBe(balance);
    });
});

test("grass is sown out of the seed silo as any crop, once, and then stands", () => {
    const drill = new SmallSeedDrill();
    return onFarm([new TrackedTractor(), drill], ({ world, field, put, until }) => {
        const silo = put(new SeedSilo(), [-40, 60], Math.PI / 2);
        expect(sowProblem(world, field.id, "grass")).toBe("There is no grass seed on the farm: buy some at a seed silo");
        stocked(silo, seedOf("grass"), 400);
        expect(startSowing(world, field.id, "grass")).toBe(true);
        until(() => sowStatus(world, field.id).state === "none");
        const used = 400 - silo.total - drill.hold.amount;
        expect(used / (AREA * 0.02)).toBeCloseTo(1, 1);
        expect([field.crop, field.growth!.sward !== undefined, field.bareSince]).toEqual(["grass", true, null]);
        expect(mowingProblem(world, field.id)).toStartWith("Ready to cut in ");
    });
});

test("just as much as the card asks for is enough for the field", () =>
    onFarm([new TrackedTractor(), new SmallSeedDrill()], ({ world, field, put, until }) => {
        stocked(put(new SeedSilo(), [-40, 60], Math.PI / 2), "wheat-seed", Math.ceil(seedNeed(world, field.id)));
        field.crop = null;
        world.resource(Clock).elapsed += 6 * MONTH;
        expect(partProblem(world, field, "wheat-seed", seedNeed(world, field.id))).toBeNull();
        expect(startSowing(world, field.id, "wheat")).toBe(true);
        until(() => {
            expect(refillProblem(world, field.id)).toBeNull();
            return sowStatus(world, field.id).state === "none";
        });
    }));

test("seed left in a drill goes back to the silo before another kind goes in, or is paid back where there is no room", async () => {
    for (const room of [true, false]) {
        const drill = new SmallSeedDrill();
        drill.hold.put(seedOf("barley"), 300);
        await onFarm([new TrackedTractor(), drill], ({ world, field, put, until }) => {
            const silo = stocked(put(new SeedSilo(), [-40, 60], Math.PI / 2), "oats-seed", room ? 1000 : 10_000);
            const { balance } = world.resource(Money);
            startSowing(world, field.id, "oats");
            until(() => drill.hold.good === "oats-seed" && drill.hold.amount > 1);
            expect(silo.stockOf("barley-seed")).toBeCloseTo(room ? 300 : 0, 6);
            expect(world.resource(Money).balance - balance).toBeCloseTo(room ? 0 : worthOf("barley-seed", 300), 0);
        });
    }
});

test("a sprayer brings what is in it to the tank for it, and fills up at the other", () => {
    const sprayer = new SmallSprayer();
    sprayer.hold.put("liquid-fertilizer", 200);
    return onFarm([new TrackedTractor(), sprayer], ({ world, field, to, put, until }) => {
        const herbicide = stocked(put(Object.assign(new LiquidTank(), { liquid: "herbicide" as const }), [-40, 60], Math.PI / 2), "herbicide", 1000);
        const fertilizer = put(new LiquidTank(), [-40, 20], Math.PI / 2);
        plant(world, field.id, "barley", sowing("barley", today(world), 1, 0.8));
        to(3.5);
        expect(startTreatment(world, field.id, "herbicide")).toBe(true);
        until(() => treatStatus(world, field.id).state === "none");
        expect(fertilizer.stockOf("liquid-fertilizer")).toBeCloseTo(200, 6);
        expect(sprayer.hold.good).toBe("herbicide");
        const used = 1000 - herbicide.stockOf("herbicide") - sprayer.hold.amount;
        expect(used / (AREA * 0.02)).toBeCloseTo(1, 1);
        expect(field.growth!.sprayed).not.toBeNull();
        // What is left in it is still the farm's.
        expect(assets(world).goods).toBeCloseTo((worthOf("herbicide", 1000 - used) + worthOf("liquid-fertilizer", 200)) * 0.8, 3);
    });
});

test("the sandbox needs no stores and fills nothing", () => {
    const drill = new SmallSeedDrill();
    return onFarm([new TrackedTractor(), drill], ({ world, field, until }) => {
        world.resource(Intake).sandbox = true;
        expect(seedNeed(world, field.id)).toBe(0);
        expect(startSowing(world, field.id, "oats")).toBe(true);
        until(() => sowStatus(world, field.id).state === "none");
        expect(drill.hold.amount).toBe(0);
    });
});

test("two fields with seed for one: the second waits for more, and says so", () =>
    onFarm([new TrackedTractor(), new SmallSeedDrill()], ({ world, field, put, until }) => {
        const silo = stocked(put(new SeedSilo(), [-40, 60], Math.PI / 2), "oats-seed", 150);
        const other = createField(world, [[0, 120], [100, 120], [100, 180], [0, 180]]);
        workSoil(world, other, "plough");
        startSowing(world, field.id, "oats");
        startSowing(world, other.id, "oats");
        until(() => refillProblem(world, field.id) !== null);
        expect(sowStatus(world, other.id).state).toBe("waiting");
        expect(runDry(world, other)?.short).toBe("No oat seed");
        stocked(silo, "oats-seed", 1000);
        expect(runDry(world, other)).toBeNull();
        until(() => sowStatus(world, field.id).state === "none" && sowStatus(world, other.id).state === "none");
        expect(other.crop).toBe("oats");
    }));

test("a field that waits for seed, or for what is to go on it, keeps no machine from other work", () =>
    onFarm([new TrackedTractor(), new SmallSeedDrill()], ({ world, field, put }) => {
        const silo = stocked(put(new SeedSilo(), [-40, 60], Math.PI / 2), "oats-seed", 200);
        for (const vehicle of world.resource(Vehicles).list) vehicle.task = "Working";
        startSowing(world, field.id, "oats");
        expect(sowingWaits(world)).toBe(true);
        silo.takeOut("oats-seed", 200);
        expect([sowingWaits(world), world.resource(Sowing).waiting.length]).toEqual([false, 1]);
        world.resource(Treating).waiting.push({ field: field.id, treatment: "solid", spare: false });
        expect(treatingWaits(world)).toBe(false);
        stocked(put(new FertilizerSilo(), [-40, 20]), "solid-fertilizer", 500);
        expect(treatingWaits(world)).toBe(true);
    }));

test("a rotation says what seed is missing, sows once it is there, and only mentions what crop care lacks", () =>
    onFarm([new TrackedTractor(), new SmallSeedDrill(), new SmallSpreader(), new MediumSprayer()], ({ world, field, to, put, until }) => {
        const rotation = createRotation(world, ["oats"]);
        assignRotation(world, [field.id], rotation.id);
        runRotations(world);
        expect(attention(world, field)).toEqual({ short: "No seed silo", full: "Build a seed silo first, to keep oat seed in" });
        const silo = put(new SeedSilo(), [-40, 60], Math.PI / 2);
        expect(attention(world, field)).toEqual({ short: "No oat seed", full: "There is no oat seed on the farm: buy some at a seed silo" });
        stocked(silo, "oats-seed", 1000);
        expect(attention(world, field)).toBeNull();
        runRotations(world);
        until(() => field.crop === "oats" && sowStatus(world, field.id).state === "none");
        to(3.9);
        runRotations(world);
        expect(treatStatus(world, field.id).state).toBe("none");
        expect(attention(world, field)).toBeNull();
        expect(careProblem(world, field)).toMatch(/^Build a liquid tank first/);
    }));
