import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock, DAYS_PER_MONTH, MONTH, today } from "../economy/clock";
import { Money } from "../economy/money";
import { SPRINKLER_DAY, WATER_PRICE } from "../economy/prices";
import { isStore, makeStructure, placementProblem, PUMP_REACH, Sprinkler, storesWith, type Structure, type StructureKind, Structures, VehicleBarn, WaterPump, WaterTank } from "../structures";
import { Intake } from "../planning/intake";
import type { Quat } from "../vehicles/rig";
import { DEFAULT_SETTINGS, Ground, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { MediumSprayer, RowCropTractor, TandemWaterTanker, UtilityTractor, type Vehicle, Vehicles } from "../vehicles";
import { DRY, Moisture, moistureOf, needsWater, setWeather, water, Weather, weatherStep, withoutWeather } from "../weather";
import { createField, deleteField, type Field, plant, setCrop, sowing, syncCover } from ".";
import { attention, runDry, runRotations } from "./automation";
import { harvestProblem } from "./harvest";
import { cancelIrrigation, ENOUGH, irrigateProblem, irrigating, Irrigating, irrigationStatus, irrigationStep, PASS, startIrrigation } from "./irrigation";
import { refillProblem } from "./refill";
import { assignRotation, createRotation, Rotations, setCare } from "./rotation";
import { fieldsInReach, sprinkled, SPRINKLE, SPRINKLED, sprinklerBill, sprinklerText, sprinklingStep, switchSprinkler, TANK_FILLS } from "./sprinkling";
import { treatProblem } from "./treatment";

const DAY = MONTH / 30;

interface Farm {
    world: World;
    /** a hectare of wheat in June, as dry as it gets */
    field: Field;
    build<S extends Structure>(kind: StructureKind, at: [number, number], heading?: number): S;
    /** Machines parked in barns of their own beside the field. */
    park(...vehicles: Vehicle[]): void;
    /** Let it work until something is so. */
    until(done: () => boolean, limit?: number): void;
}

/** Flat ground with clear weather, and water far away but in the corner where x and z are both below -400. */
async function onFarm(check: (farm: Farm) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const size = 1024;
        const waterDistance = Float32Array.from({ length: RESOLUTION * RESOLUTION }, (_, k) => {
            const at = (i: number) => (i / (RESOLUTION - 1) - 0.5) * size;
            return Math.max(0, at(k % RESOLUTION) + 400, at(Math.floor(k / RESOLUTION)) + 400);
        });
        const map = { settings: { ...DEFAULT_SETTINGS, size, seed: 21 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), waterDistance, min: 5, max: 5 } as unknown as Heightmap;
        world.resource(Terrain).map = map;
        world.resource(Clock).elapsed += (17.2 - today(world)) * MONTH;
        setWeather(world, "clear");
        weatherStep(world);
        const field = createField(world, [[0, 0], [100, 0], [100, 100], [0, 100]]);
        plant(world, field.id, "wheat", { ...sowing("wheat", today(world) - 8.5, 1), drilled: false });
        world.resource(Ground).cover.reset(size);
        syncCover(world, map);
        dry(world, field);
        irrigationStep(world);
        const { list } = world.resource(Structures);
        const build = <S extends Structure>(kind: StructureKind, at: [number, number], heading = 0): S => {
            const structure = Object.assign(makeStructure(kind), { id: 100 + list.length, position: at, heading, construction: null });
            list.push(structure);
            return structure as unknown as S;
        };
        check({
            world,
            field,
            build,
            park(...vehicles) {
                const barn = build<VehicleBarn>("vehicle-barn", [50, -70]);
                vehicles.forEach((vehicle, bay) => {
                    Object.assign(vehicle, { id: world.resource(Vehicles).list.length + 1, home: { parking: barn.id, bay } });
                    const { at, heading } = barn.bayPose(bay);
                    vehicle.place(at, heading);
                    world.resource(Vehicles).list.push(vehicle);
                });
            },
            until(done, limit = 4000) {
                for (let seconds = 0; !done(); seconds += 0.1) {
                    if (seconds > limit) throw new Error(`still waiting: ${world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
                    for (const vehicle of world.resource(Vehicles).list) vehicle.advance(0.1);
                    irrigationStep(world, 0.1);
                }
            },
        });
    } finally {
        app.dispose();
    }
}

/** Take water out of a field's soil. */
function dry(world: World, field: Field, to = 0.1): void {
    expect(moistureOf(world, field)).not.toBeNull();
    world.resource(Moisture).get(field.id)!.level = to;
}

/** Let days pass for the sprinklers and tanks alone, with the soil left as it is. */
function days(world: World, count: number): void {
    sprinklingStep(world);
    world.resource(Clock).elapsed += count * DAY;
    sprinklingStep(world);
}

test("a pump has to stand close to water, and a water tank anywhere", () =>
    onFarm(({ world }) => {
        const at = (kind: StructureKind, x: number) => placementProblem(world, Object.assign(makeStructure(kind), { position: [x, x] }));
        expect(at("water-pump", -300)).toBe(`Too far from water: put it within ${PUMP_REACH} m of a lake or river`);
        expect(at("water-pump", -390)).toBeNull();
        expect(at("water-tank", -300)).toBeNull();
    }));

test("a water tank fills up slowly for a price, stops without money, and nothing hauls from it", () =>
    onFarm(({ world, build }) => {
        const tank = build<WaterTank>("water-tank", [200, 0]);
        const money = world.resource(Money);
        const before = money.balance;
        days(world, 2);
        expect(tank.stockOf("water")).toBeCloseTo(2 * TANK_FILLS, 6);
        expect(before - money.balance).toBeCloseTo((2 * TANK_FILLS * WATER_PRICE) / 1000, 6);
        money.balance = 0;
        days(world, 2);
        expect([tank.stockOf("water"), tank.unpaid, money.balance]).toEqual([2 * TANK_FILLS, true, 0]);
        money.balance = 1e6;
        days(world, 30);
        expect([tank.stockOf("water"), tank.unpaid]).toEqual([tank.capacityOf("water"), false]);
        const full = money.balance;
        days(world, 5);
        expect(money.balance).toBe(full);
        expect(isStore(tank)).toBe(true);
        expect(storesWith(world, "water")).toEqual([]);
        // The sandbox pays nothing.
        world.resource(Intake).sandbox = true;
        tank.takeOut("water", 1000);
        days(world, 1);
        expect([tank.stockOf("water"), money.balance]).toEqual([tank.capacityOf("water"), full]);
    }));

test("it says what is missing to water a field, one thing after the other", () =>
    onFarm(({ world, field, build, park }) => {
        const problem = () => irrigateProblem(world, field.id);
        expect(problem()).toBe("Buy a water tanker in the shop");
        const tanker = new TandemWaterTanker();
        park(tanker);
        expect(problem()).toBe("Buy a tractor to pull the water tanker");
        park(new UtilityTractor());
        expect(problem()).toBe("Buy a tractor strong enough to pull the water tanker");
        park(new RowCropTractor());
        expect(problem()).toContain("There is nowhere to fill the water tanker: build a water tank");
        const pump = build<WaterPump>("water-pump", [200, 0]);
        pump.construction = 0.5;
        expect(problem()).toContain("nowhere to fill");
        pump.construction = null;
        expect(problem()).toBeNull();
    }));

test("only a crop that can use it is watered", () =>
    onFarm(({ world, field, build, park }) => {
        build("water-pump", [200, 0]);
        park(new TandemWaterTanker(), new RowCropTractor());
        const problem = () => irrigateProblem(world, field.id);
        water(world, field, 200);
        expect(moistureOf(world, field)!).toBeGreaterThan(ENOUGH);
        expect(problem()).toBe("The soil has water enough for now");
        dry(world, field);
        const { growth } = field;
        field.growth = { ...growth!, ripe: today(world) + 0.01 };
        expect(problem()).toBe("The crop ripens and needs no more water");
        setCrop(world, field.id, null);
        expect(problem()).toBe("There is no crop to water");
        expect(irrigateProblem(world, createField(world, [[300, 0], [400, 0], [400, 100]], { owner: 1 }).id)).toBe("It isn't your field");
        withoutWeather(world);
        expect(problem()).toBe("Without weather nothing dries out");
    }));

test("a tanker fills up, waters all of a field once, and does the crop no harm", () =>
    onFarm(({ world, field, build, park, until }) => {
        const tank = build<WaterTank>("water-tank", [170, 50], -Math.PI / 2);
        tank.putIn("water", 60_000);
        const tanker = new TandemWaterTanker();
        park(tanker, new RowCropTractor());
        const { yield: liters } = field.growth!;
        const whole = water(world, field, PASS)! - 0.1;
        dry(world, field);
        expect(startIrrigation(world, field.id)).toBe(true);
        expect(irrigationStatus(world, field.id).state).toBe("fetching");
        expect(irrigating(world, field.id)).toBe("It is being watered");
        expect(harvestProblem(world, field.id)).toBe("It is being watered");
        world.resource(Vehicles).list.push(Object.assign(new MediumSprayer(), { id: 90, task: "Working" }));
        expect(treatProblem(world, field.id, "liquid")).toBe("It is being watered");
        until(() => irrigationStatus(world, field.id).state === "working");
        expect(tanker.water).toBeCloseTo(tanker.tank, 6);
        until(() => irrigationStatus(world, field.id).progress > 0.5);
        const half = moistureOf(world, field)!;
        expect(half).toBeGreaterThan(0.1 + whole * 0.3);
        expect(half).toBeLessThan(0.1 + whole * 0.75);
        expect([tanker.open, tanker.cropHeight > 0.5]).toEqual([1, true]);
        // Its boom is drawn open, and folded again at home.
        const boom = () => (tanker as unknown as { nodeMotion(node: { name: string }): Quat | null }).nodeMotion({ name: "Boom_L" });
        const out = boom();
        expect(out).not.toBeNull();
        until(() => irrigationStatus(world, field.id).state === "none");
        // The ground cells of the field make up its area but for a few at the edge.
        expect(moistureOf(world, field)! / (0.1 + whole)).toBeCloseTo(1, 1);
        expect(60_000 - tank.stockOf("water") - tanker.water).toBeGreaterThan(9500);
        expect(60_000 - tank.stockOf("water") - tanker.water).toBeLessThan(10_300);
        expect(field.growth!.yield).toBe(liters);
        expect([tanker.task, tanker.open]).toEqual([null, 0]);
        expect(boom()).not.toEqual(out);
    }));

test("without water left the tanker waits and says so, and goes on once there is some", () =>
    onFarm(({ world, field, build, park, until }) => {
        const tank = build<WaterTank>("water-tank", [170, 50], -Math.PI / 2);
        park(new TandemWaterTanker(), new RowCropTractor());
        assignRotation(world, [field.id], 1);
        expect(startIrrigation(world, field.id)).toBe(true);
        until(() => refillProblem(world, field.id) !== null);
        expect(refillProblem(world, field.id)).toStartWith("The water tank is empty: it fills up by itself");
        expect(attention(world, field)?.short).toBe("No water");
        expect(runDry(world, field)?.full).toBe(refillProblem(world, field.id)!);
        tank.unpaid = true;
        until(() => refillProblem(world, field.id) === "The water tank is empty, and there is no money to fill it");
        tank.putIn("water", 20_000);
        until(() => irrigationStatus(world, field.id).state === "working");
        expect(refillProblem(world, field.id)).toBeNull();
    }));

test("an order waits for a tanker, can be taken back, and lapses when rain comes first or the field goes", () =>
    onFarm(({ world, field, build, park }) => {
        build("water-pump", [200, 0]);
        const tanker = new TandemWaterTanker();
        park(tanker, new RowCropTractor());
        tanker.task = "Working";
        const waiting = () => world.resource(Irrigating).waiting.length;
        expect(startIrrigation(world, field.id)).toBe(true);
        expect(irrigateProblem(world, field.id)).toBe("It waits for a water tanker already");
        // One that only waits keeps nothing else off the field.
        expect(irrigating(world, field.id)).toBeNull();
        cancelIrrigation(world, field.id);
        expect(waiting()).toBe(0);
        startIrrigation(world, field.id);
        irrigationStep(world);
        expect(waiting()).toBe(1);
        water(world, field, 200);
        irrigationStep(world);
        expect(waiting()).toBe(0);
        dry(world, field);
        startIrrigation(world, field.id);
        deleteField(world, field.id);
        irrigationStep(world);
        expect(waiting()).toBe(0);
    }));

test("the sandbox waters for nothing: at once without machines, and without a place to fill up", () =>
    onFarm(({ world, field, park, until }) => {
        world.resource(Intake).sandbox = true;
        const before = world.resource(Money).balance;
        expect(startIrrigation(world, field.id)).toBe(true);
        expect(moistureOf(world, field)!).toBeGreaterThan(0.25);
        dry(world, field);
        const tanker = new TandemWaterTanker();
        park(tanker, new RowCropTractor());
        expect(startIrrigation(world, field.id)).toBe(true);
        until(() => !tanker.task);
        expect(moistureOf(world, field)!).toBeGreaterThan(0.25);
        expect([tanker.water, world.resource(Money).balance]).toEqual([0, before]);
    }));

test("a rotation waters only when told to, when it is dry, not in the rain, and says what is missing", () =>
    onFarm(({ world, field, build, park }) => {
        const { id } = createRotation(world, ["wheat"]);
        assignRotation(world, [field.id], id);
        const { irrigate } = world.resource(Rotations).list.find((r) => r.id === id)!;
        expect(irrigate).toBe(false);
        const state = () => irrigationStatus(world, field.id).state;
        expect(attention(world, field)).toBeNull();
        setCare(world, id, "irrigate", true);
        expect(attention(world, field)).toEqual({ short: "No water tanker", full: "Buy a water tanker in the shop" });
        park(new TandemWaterTanker(), new RowCropTractor());
        expect(attention(world, field)?.short).toBe("No water");
        runRotations(world);
        expect(state()).toBe("none");
        build("water-pump", [200, 0]);
        expect(attention(world, field)).toBeNull();
        setWeather(world, "rain");
        runRotations(world);
        expect(state()).toBe("none");
        setWeather(world, "clear");
        water(world, field, 60);
        runRotations(world);
        expect(state()).toBe("none");
        dry(world, field);
        setCare(world, id, "irrigate", false);
        runRotations(world);
        expect(state()).toBe("none");
        setCare(world, id, "irrigate", true);
        runRotations(world);
        expect(state()).toBe("fetching");
    }));

test("a sprinkler waters the share of a field it reaches, for a price, until that has enough", () =>
    onFarm(({ world, field, build }) => {
        // Beside the middle of an edge it covers most of half a circle.
        const sprinkler = build<Sprinkler>("sprinkler", [50, -2]);
        const share = sprinkler.shareOf(field);
        expect(share).toBeGreaterThan(0.45);
        expect(share).toBeLessThan((Math.PI * sprinkler.reach ** 2) / 2 / 10_000);
        expect(fieldsInReach(world, sprinkler)).toEqual([field]);
        const money = world.resource(Money);
        const before = money.balance;
        const each = water(world, field, SPRINKLE, share)! - 0.1;
        dry(world, field);
        days(world, 1);
        expect([sprinkler.running, sprinklerText(world, sprinkler)]).toEqual([true, "Watering"]);
        expect(sprinklerBill(world)).toBe(SPRINKLER_DAY * DAYS_PER_MONTH);
        expect(moistureOf(world, field)!).toBeCloseTo(0.1 + each, 6);
        expect(before - money.balance).toBeCloseTo(SPRINKLER_DAY, 6);
        // It goes on past the point where a dry field would have it begin.
        dry(world, field, DRY + 0.02);
        expect(needsWater(world, field)).toBe(false);
        days(world, 1);
        expect(sprinkler.running).toBe(true);
        dry(world, field, SPRINKLED + 0.01);
        days(world, 1);
        expect(sprinkler.running).toBe(false);
        dry(world, field, DRY + 0.02);
        const paid = money.balance;
        days(world, 1);
        expect([sprinkler.running, money.balance, sprinklerBill(world)]).toEqual([false, paid, 0]);
    }));

test("a sprinkler stands still when it is off, in the rain, without money or with nothing dry in reach", () =>
    onFarm(({ world, field, build }) => {
        const sprinkler = build<Sprinkler>("sprinkler", [50, -2]);
        const far = build<Sprinkler>("sprinkler", [50, -200]);
        const runs = () => {
            days(world, 0.5);
            return sprinkler.running;
        };
        expect(runs()).toBe(true);
        expect([far.running, sprinklerText(world, far)]).toEqual([false, "No field in reach"]);
        expect(sprinkled(world, field)).toBe(sprinkler.shareOf(field) >= 0.5);
        const level = moistureOf(world, field)!;
        switchSprinkler(world, sprinkler, false);
        expect(sprinkler.running).toBe(false);
        expect([runs(), sprinklerText(world, sprinkler), sprinkled(world, field)]).toEqual([false, "Off", false]);
        switchSprinkler(world, sprinkler, true);
        setWeather(world, "rain");
        expect(runs()).toBe(false);
        setWeather(world, "clear");
        world.resource(Money).balance = 0;
        expect(runs()).toBe(false);
        expect(sprinklerText(world, sprinkler)).toBe("You can't afford to run it");
        expect(moistureOf(world, field)).toBe(level);
        world.resource(Money).balance = 1000;
        expect(runs()).toBe(true);
        world.resource(Weather).on = false;
        expect(runs()).toBe(false);
    }));

test("two sprinklers do a field without the tanker, and a rotation leaves it to them", () =>
    onFarm(({ world, field, build, park }) => {
        const both = [build<Sprinkler>("sprinkler", [50, -2]), build<Sprinkler>("sprinkler", [50, 102])];
        build("water-pump", [200, 0]);
        park(new TandemWaterTanker(), new RowCropTractor());
        const { id } = createRotation(world, ["wheat"]);
        setCare(world, id, "irrigate", true);
        assignRotation(world, [field.id], id);
        expect(sprinkled(world, field)).toBe(true);
        runRotations(world);
        expect(irrigationStatus(world, field.id).state).toBe("none");
        for (const sprinkler of both) switchSprinkler(world, sprinkler, false);
        runRotations(world);
        expect(irrigationStatus(world, field.id).state).toBe("fetching");
    }));
