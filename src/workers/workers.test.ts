import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock, MONTH } from "../economy/clock";
import { Money } from "../economy/money";
import { WAGES } from "../economy/prices";
import { createField, type Field, Fields } from "../fields";
import { standingRipe } from "../fields/crop-types";
import { Mowing } from "../fields/mowing";
import { Tilling } from "../fields/tillage";
import { Treating } from "../fields/treatment";
import { findRig } from "../hitching";
import { Intake } from "../planning/intake";
import { deleteProblem, Farmhouse, type Housing, makeStructure, Structures, WorkersCabin } from "../structures";
import { DEFAULT_SETTINGS, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { CombineHarvester, Drill, GrainTruck, SmallSeedDrill, UtilityTractor, type Vehicle, Vehicles } from "../vehicles";
import { dismiss, driverOf, driverStays, freeDrivers, hire, hireProblem, lentDrivers, wageBill, workers, workersStep } from ".";
import { activeSteps, seasonalStep, setWanted, workersWanted } from "./seasonal";

/** A world with a farmhouse and a cabin, and nothing going on by itself. */
async function withHouses(check: (world: World, farmhouse: Farmhouse, cabin: WorkersCabin) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        world.resource(Terrain).map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), min: 5, max: 5 } as unknown as Heightmap;
        const [farmhouse, cabin] = (["farmhouse", "workers-cabin"] as const).map((kind, i) => Object.assign(makeStructure(kind), { id: i + 1 })) as [Farmhouse, WorkersCabin];
        world.resource(Structures).list.push(farmhouse, cabin);
        check(world, farmhouse, cabin);
    } finally {
        app.dispose();
    }
}

/** Let months pass, in the short steps the game takes them in. */
function pass(world: World, months: number): void {
    const clock = world.resource(Clock);
    const end = clock.elapsed + months * MONTH;
    while (clock.elapsed < end - 1e-6) {
        clock.elapsed = Math.min(end, clock.elapsed + 9);
        seasonalStep(world);
        workersStep(world);
    }
}

function machine<V extends Vehicle>(world: World, vehicle: V, task: string | null = "Working"): V {
    const { list } = world.resource(Vehicles);
    list.push(Object.assign(vehicle, { id: list.length + 1, task, home: { parking: 0, bay: 0 } }));
    return vehicle;
}

const money = (world: World) => world.resource(Money);
const many = (world: World, house: Housing, kind: "permanent" | "seasonal", count: number) => Array.from({ length: count }, () => hire(world, house, kind)!);

test("everything that drives needs somebody, implements don't, and the sandbox does without", () =>
    withHouses((world, farmhouse) => {
        expect(freeDrivers(world)).toBe(1);
        const tractor = machine(world, new UtilityTractor(), null);
        const drill = machine(world, new SmallSeedDrill(), null);
        const rig = () => findRig(world, [0, 0], (v): v is Drill => v instanceof Drill);
        expect(rig()?.tractor).toBe(tractor);
        const combine = machine(world, new CombineHarvester());
        expect(freeDrivers(world)).toBe(0);
        expect(rig()).toBeNull();
        const [worker] = many(world, farmhouse, "permanent", 1);
        expect(rig()?.tractor).toBe(tractor);
        tractor.task = drill.task = "Sowing";
        expect(freeDrivers(world)).toBe(0);
        workersStep(world);
        // The farmer first, and everybody keeps what they have.
        expect([tractor, combine, drill].map((v) => driverOf(world, v))).toEqual(["You", worker!.name, null]);
        tractor.task = null;
        workersStep(world);
        expect([tractor, combine].map((v) => driverOf(world, v))).toEqual([null, worker!.name]);
        world.resource(Intake).sandbox = true;
        expect(freeDrivers(world)).toBe(Infinity);
        expect(wageBill(world)).toBe(0);
    }));

test("a combine that stands still lends its driver to what empties it, and to nothing else", () =>
    withHouses((world) => {
        const combine = machine(world, new CombineHarvester());
        workersStep(world);
        expect([freeDrivers(world), lentDrivers(world)]).toEqual([0, 0]);
        combine.holding = true;
        combine.speed = 2;
        expect(lentDrivers(world)).toBe(0);
        combine.speed = 0;
        expect([freeDrivers(world), lentDrivers(world)]).toEqual([0, 1]);
        const truck = machine(world, new GrainTruck());
        expect([freeDrivers(world), lentDrivers(world)]).toEqual([-1, 0]);
        workersStep(world);
        expect([combine, truck].map((v) => driverOf(world, v))).toEqual([null, "You"]);
        truck.task = null;
        expect(lentDrivers(world)).toBe(1);
        combine.holding = false;
        workersStep(world);
        expect(driverOf(world, combine)).toBe("You");
    }));

test("houses have so many beds, a cabin is for seasonal workers, and nobody is hired without a wage at hand", () =>
    withHouses((world, farmhouse, cabin) => {
        expect(hireProblem(world, cabin, "permanent")).toBe("Permanent workers want to live in a farmhouse");
        many(world, farmhouse, "permanent", 3);
        expect(hire(world, farmhouse, "seasonal")).not.toBeNull();
        expect(hireProblem(world, farmhouse, "seasonal")).toBe("Every bed is taken");
        expect(new Set(workers(world).map((w) => w.name)).size).toBe(4);
        expect(wageBill(world)).toBe(3 * WAGES.permanent + WAGES.seasonal);
        expect(deleteProblem(world, farmhouse.id)).toBe("Workers live here");
        expect(deleteProblem(world, cabin.id)).toBeNull();
        money(world).balance = WAGES.seasonal - 1;
        expect(hireProblem(world, cabin, "seasonal")).toBe("You need a month's wage at hand: €3,200");
        money(world).balance = WAGES.seasonal;
        cabin.construction = 0.5;
        expect(hire(world, cabin, "seasonal")).toBeNull();
        cabin.construction = null;
        expect(hire(world, cabin, "seasonal")).not.toBeNull();
    }));

test("wages are paid on the 1st for the time worked, and a dismissed worker gets notice", () =>
    withHouses((world, farmhouse) => {
        const start = money(world).balance;
        pass(world, 0.5);
        const [worker] = many(world, farmhouse, "permanent", 1);
        pass(world, 0.4);
        expect(money(world).balance).toBe(start);
        pass(world, 0.2);
        expect(money(world).balance).toBeCloseTo(start - WAGES.permanent * 0.5, 0);
        pass(world, 2);
        expect(money(world).balance).toBeCloseTo(start - WAGES.permanent * 2.5, 0);
        // The machine is brought home first, and nothing new is begun with it.
        const tractor = machine(world, new UtilityTractor());
        const truck = machine(world, new GrainTruck());
        workersStep(world);
        expect(worker!.vehicle).toBe(truck);
        dismiss(world, worker!);
        dismiss(world, worker!);
        expect([driverStays(world, truck), driverStays(world, tractor)]).toEqual([false, true]);
        pass(world, 0.4);
        expect(farmhouse.residents).toEqual([worker!]);
        expect(freeDrivers(world)).toBe(0);
        truck.task = null;
        expect(freeDrivers(world)).toBe(0);
        pass(world, 0.01);
        expect(farmhouse.residents).toEqual([]);
        // Worked three months in all, and one more for notice.
        expect(start - money(world).balance).toBeGreaterThan(WAGES.permanent * 3.99);
        expect(start - money(world).balance).toBeLessThan(WAGES.permanent * 4.03);
    }));

test("without money workers stop, go on once they are paid, and leave after a month", () =>
    withHouses((world, farmhouse) => {
        many(world, farmhouse, "permanent", 2);
        money(world).balance = WAGES.permanent + 100;
        pass(world, 1.1);
        // There was enough for one of them.
        expect(money(world).balance).toBeCloseTo(100, 0);
        expect(freeDrivers(world)).toBe(2);
        money(world).balance = 10_000;
        pass(world, 0.05);
        expect(freeDrivers(world)).toBe(3);
        expect(money(world).balance).toBeCloseTo(10_000 - WAGES.permanent, 0);
        money(world).balance = 0;
        pass(world, 1);
        expect([workers(world).length, freeDrivers(world)]).toEqual([2, 1]);
        pass(world, 1);
        expect(workers(world)).toEqual([]);
        expect(money(world).balance).toBe(0);
    }));

/** A field with ripe wheat on it. */
function ripeField(world: World): Field {
    const field = createField(world, [[-50, -50], [50, -50], [50, 50], [-50, 50]])!;
    field.crop = "wheat";
    field.growth = { ...standingRipe("wheat", world.resource(Clock).elapsed / MONTH + 1), spoils: Infinity };
    return field;
}

test("a cabin hires for the work there is, keeps who is needed after a term, and lets the others go", () =>
    withHouses((world, farmhouse, cabin) => {
        setWanted(world, cabin, "harvesting", 5);
        setWanted(world, cabin, "cultivating", 1);
        expect(cabin.wanted).toEqual({ cultivating: 1, sowing: 0, treating: 0, harvesting: 2 });
        // Together, as far as there are beds.
        expect([[], ["cultivating"], ["sowing"], ["cultivating", "harvesting"]].map((steps) => workersWanted(cabin, steps as never))).toEqual([0, 1, 0, 2]);
        expect(workersWanted(farmhouse, ["harvesting"])).toBe(0);

        const field = ripeField(world);
        // Nothing here could cut it.
        expect(activeSteps(world)).toEqual([]);
        machine(world, new CombineHarvester(), null);
        expect(activeSteps(world)).toEqual(["harvesting"]);
        pass(world, 0.05);
        expect(cabin.residents.map((w) => w.kind)).toEqual(["seasonal", "seasonal"]);
        expect(farmhouse.residents).toEqual([]);
        const hired = [...cabin.residents];

        // The field is cut, and there is stubble to work: they stay for their term, and one of them for another.
        world.resource(Fields).list = world.resource(Fields).list.filter((f) => f !== field);
        world.resource(Tilling).waiting.push({ field: field.id, sown: field.sown, category: "plough" });
        expect(activeSteps(world)).toEqual(["cultivating"]);
        pass(world, 2.9);
        expect(cabin.residents).toEqual(hired);
        pass(world, 0.2);
        expect(cabin.residents).toHaveLength(1);
        world.resource(Tilling).waiting = [];
        pass(world, 2.8);
        expect(cabin.residents).toHaveLength(1);
        pass(world, 0.2);
        expect(cabin.residents).toEqual([]);
    }));

test("mowing is harvest work, and ready grass alone is no reason to hire", () =>
    withHouses((world, _, cabin) => {
        machine(world, new CombineHarvester(), null);
        setWanted(world, cabin, "harvesting", 1);
        const field = ripeField(world);
        Object.assign(field, { crop: "grass", growth: standingRipe("grass", 4) });
        expect(activeSteps(world)).toEqual([]);
        world.resource(Mowing).waiting.push({ field: field.id, sown: field.sown });
        expect(activeSteps(world)).toEqual(["harvesting"]);
    }));

test("a field that waits to be fertilized or sprayed is crop care", () =>
    withHouses((world, _, cabin) => {
        setWanted(world, cabin, "treating", 1);
        expect(activeSteps(world)).toEqual([]);
        world.resource(Treating).waiting.push({ field: 1, treatment: "herbicide", cost: 250, spare: false });
        expect(activeSteps(world)).toEqual(["treating"]);
        expect(workersWanted(cabin, activeSteps(world))).toBe(1);
    }));

test("a neighbour's ripe field is no reason to hire", () =>
    withHouses((world, _, cabin) => {
        machine(world, new CombineHarvester(), null);
        setWanted(world, cabin, "harvesting", 1);
        const field = ripeField(world);
        field.owner = 2;
        pass(world, 0.05);
        expect(cabin.residents).toEqual([]);
        field.owner = 0;
        pass(world, 0.05);
        expect(cabin.residents).toHaveLength(1);
    }));
