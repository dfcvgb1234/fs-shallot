import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { Clock, MONTH, today } from "../economy/clock";
import { harvested, plant, sowing, createField, type Field, syncCover, workSoil } from "../fields";
import { runRotations } from "../fields/automation";
import { assignRotation, createRotation, setCare } from "../fields/rotation";
import { fertilizerFactor, startTreatment, treatmentNeed, treatProblem, treatStatus, treatStep, untimely } from "../fields/treatment";
import { tillStatus } from "../fields/tillage";
import { SPREAD_RATE } from "../goods";
import { cargoOf } from "../vehicles";
import { Farmhouse, fitsIn, LargeSpace, Structures, VehicleBarn } from "../structures";
import { DEFAULT_SETTINGS, Ground, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { buildRig, MediumFeedMixer, type Implement, LivestockHauler, MilkTanker, SmallCultivator, SmallSeedDrill, LargeFeedMixer, MediumStrawBlower, RowCropTractor, SHOP, TrackedTractor, TrailedManureSpreader, UtilityTractor, type Vehicle, Vehicles } from "../vehicles";
import { axisAngle, compose, type Pose, type Quat } from "../vehicles/rig";
import type { RigNode } from "../vehicles/vehicle";
import { hire, Workers } from "../workers";
import { ManureStore } from ".";

const AREA = 9600;

/** A field of 120 by 80 m that barley was just cut on, in August, with machines and a manure store beside it. */
async function onField(machines: Vehicle[], check: (world: World, field: Field, store: ManureStore, until: (done: () => boolean) => void) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        let nextId = 1000;
        const put = <S extends VehicleBarn | Farmhouse | ManureStore>(structure: S, at: [number, number], heading = 0): S => {
            Object.assign(structure, { id: nextId++, position: at, heading, construction: null });
            world.resource(Structures).list.push(structure);
            return structure;
        };
        machines.forEach((vehicle, i) => {
            const barn = put(new VehicleBarn(), [-60 - 40 * i, -60]);
            Object.assign(vehicle, { id: i + 1, home: { parking: barn.id, bay: 0 } });
            barn.bays[0] = vehicle;
            const { at, heading } = barn.bayPose(0);
            vehicle.place(at, heading);
            world.resource(Vehicles).list.push(vehicle);
        });
        const house = put(new Farmhouse(), [400, 400]);
        for (let i = 0; i < 2; i++) hire(world, house, "permanent")!.reckoned = Infinity;
        world.resource(Workers).version++;
        const map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), waterDistance: new Float32Array(RESOLUTION * RESOLUTION).fill(500), min: 5, max: 5 } as unknown as Heightmap;
        world.resource(Terrain).map = map;
        world.resource(Clock).elapsed += (7.2 - today(world)) * MONTH;
        const field = createField(world, [[0, 0], [120, 0], [120, 80], [0, 80]]);
        world.resource(Ground).cover.reset(1024);
        syncCover(world, map);
        plant(world, field.id, "barley", sowing("barley", today(world) - 5, 1, 0.8));
        harvested(world, field);
        // As if a combine had done it, that is home by now.
        Object.assign(field, { crop: null, growth: null });
        treatStep(world, 0);
        check(world, field, put(new ManureStore(), [-40, 60], Math.PI / 2), (done) => {
            for (let seconds = 0; seconds < 6000; seconds += 0.1) {
                if (done()) return;
                for (const vehicle of world.resource(Vehicles).list) vehicle.advance(0.1);
                treatStep(world, 0.1);
            }
            throw new Error(`still waiting: ${machines.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        });
    } finally {
        app.dispose();
    }
}

test("manure goes on stubble and worked soil before sowing, once, and not on a crop or new ground", () =>
    onField([], (world, field) => {
        expect(untimely(field, "manure", 7.2)).toBeNull();
        expect(untimely(field, "solid", 7.2)).toBe("Work the stubble into the soil first");
        workSoil(world, field, "plough");
        expect(untimely(field, "manure", 7.2)).toBeNull();
        field.soil = "unbroken";
        expect(untimely(field, "manure", 7.2)).toBe("Plough the new ground first");
        field.soil = "worked";
        field.fertilized = "manure";
        expect(fertilizerFactor(field)).toBeCloseTo(1.2, 9);
        for (const treatment of ["solid", "manure"] as const) expect(untimely(field, treatment, 7.2)).toBe("This crop has been fertilized");
        plant(world, field.id, "wheat", sowing("wheat", today(world), 1));
        expect(untimely(field, "liquid", 9)).toBe("This crop has been fertilized");
        field.fertilized = null;
        expect(untimely(field, "manure", 9, true)).toBe("Manure goes on bare ground, before sowing");
    }));

test("it takes a spreader, a tractor and a store with some in it", () =>
    onField([], (world, field, store) => {
        const problem = () => treatProblem(world, field.id, "manure");
        const { list } = world.resource(Vehicles);
        expect(problem()).toBe("Buy a manure spreader in the shop");
        list.push(new TrailedManureSpreader());
        expect(problem()).toBe("Buy a tractor to pull the manure spreader");
        list.push(new UtilityTractor());
        expect(problem()).toBe("There is no manure in store: it comes from barns with animals near a manure store");
        store.putIn("manure", 100);
        expect(problem()).toBeNull();
        store.construction = 0.5;
        expect(problem()).toBe("Build a manure store near a barn with animals first");
    }));

test("the spreader fills at the manure store and spreads just what the field takes", () => {
    const spreader = new TrailedManureSpreader();
    return onField([new TrackedTractor(), spreader], (world, field, store, until) => {
        store.putIn("manure", 20_000);
        expect(startTreatment(world, field.id, "manure")).toBe(true);
        until(() => treatStatus(world, field.id).state === "none");
        const used = 20_000 - store.stockOf("manure") - spreader.hold.amount;
        expect(used / (AREA * SPREAD_RATE.manure)).toBeCloseTo(1, 1);
        expect([field.fertilized, field.soil]).toEqual(["manure", "stubble"]);
        workSoil(world, field, "cultivator");
        expect(field.fertilized).toBe("manure");
    });
});

test("a rotation that is not to fertilize has the soil worked at once", () =>
    onField([new TrackedTractor(), new TrailedManureSpreader(), new TrackedTractor(), new SmallCultivator(), new SmallSeedDrill()], (world, field, store) => {
        const { id } = createRotation(world, ["wheat", "barley"]);
        const state = () => [treatStatus(world, field.id).state !== "none", tillStatus(world, field.id).state !== "none"];
        assignRotation(world, [field.id], id);
        store.putIn("manure", treatmentNeed(world, field.id, "manure") + 100);
        setCare(world, id, "fertilize", false);
        for (const vehicle of world.resource(Vehicles).list) vehicle.task = "Working";
        runRotations(world);
        expect(state()).toEqual([false, true]);
    }));

test("a rotation that fertilizes waits for the manure, and leaves it when there is too little", async () => {
    for (const enough of [true, false])
        await onField([new TrackedTractor(), new TrailedManureSpreader(), new TrackedTractor(), new SmallCultivator(), new SmallSeedDrill()], (world, field, store) => {
            const { id } = createRotation(world, ["wheat", "barley"]);
            assignRotation(world, [field.id], id);
            store.putIn("manure", treatmentNeed(world, field.id, "manure") + (enough ? 1 : -100));
            for (const vehicle of world.resource(Vehicles).list) vehicle.task = "Working";
            runRotations(world);
            expect([treatStatus(world, field.id).state, tillStatus(world, field.id).state]).toEqual(enough ? ["waiting", "none"] : ["none", "waiting"]);
            if (!enough) return;
            // It is given up when time runs short to work the soil and sow.
            world.resource(Clock).elapsed += (9.4 - today(world)) * MONTH;
            runRotations(world);
            expect([treatStatus(world, field.id).state, tillStatus(world, field.id).state]).toEqual(["none", "waiting"]);
        });
});

test("a crop that was just sown leaves nothing of its season to the crop after it", () =>
    onField([new TrackedTractor(), new TrailedManureSpreader(), new SmallSeedDrill()], (world, field) => {
        assignRotation(world, [field.id], createRotation(world, ["wheat", "barley"]).id);
        workSoil(world, field, "plough");
        plant(world, field.id, "wheat", sowing("wheat", today(world), 1, 0.8));
        runRotations(world);
        expect(field.sowBy ?? null).toBeNull();
    }));

const machines = [new MediumFeedMixer(), new MediumStrawBlower(), new MilkTanker(), new LivestockHauler(), new TrailedManureSpreader()];
const KINDS = ["feed-mixer", "straw-blower", "tanker", "livestock-trailer", "manure-spreader"];
const everySize = SHOP.map((Model) => new Model()).filter((v) => KINDS.includes(v.category)) as Implement[];

test("each machine for animals is as big as its model, fits a large space and goes behind the tractors it should", async () => {
    // Each comes in three sizes, small to large, and the large one needs a stronger tractor. A load of straw is light.
    expect(everySize.map((tool) => new UtilityTractor().canTow(tool))).toEqual(everySize.map((tool, i) => i % 3 < 2 || tool.category === "straw-blower"));
    for (const tool of everySize) {
        const { nodes, meshes, instances } = await loadGltf(new URL(`../../public/${tool.asset}`, import.meta.url));
        const rig = buildRig({ nodes, primitives: [] });
        const poses: Pose[] = [];
        for (const node of rig.nodes) poses.push(node.parent < 0 ? node : compose(poses[node.parent]!, node));
        const at = (name: string) => poses[rig.nodes.findIndex((node) => node.name === name)]!.translation;
        tool.drawbar.forEach((v, i) => expect(at("Hitch")[i]!).toBeCloseTo(v, 1));
        const wheels = rig.nodes.filter((node) => /^wheel/i.test(node.name)).map((node) => node.translation[2]);
        expect(wheels.reduce((sum, z) => sum + z, 0) / wheels.length).toBeCloseTo(tool.axle, 1);
        let [side, high, back] = [0, 0, 0];
        for (const { mesh, nodeIndex } of instances) {
            const { vertices } = meshes[mesh]!;
            for (let k = 0; k < vertices.length; k += 8) {
                const [x, y, z] = compose(poses[nodeIndex]!, { translation: [vertices[k]!, vertices[k + 1]!, vertices[k + 2]!], rotation: [0, 0, 0, 1], scale: 1 }).translation;
                [side, high, back] = [Math.max(side, Math.abs(x)), Math.max(high, y), Math.min(back, z)];
            }
        }
        expect(Math.abs(2 * side - tool.width)).toBeLessThan(0.1);
        expect(Math.abs(high - tool.height)).toBeLessThan(0.1);
        expect(Math.abs(-2 * back - tool.length)).toBeLessThan(0.1);
        expect(fitsIn(new LargeSpace(), tool)).toBe(true);
        expect(new RowCropTractor().canTow(tool)).toBe(true);
    }
});

test("what moves on them moves while something goes on or off", () => {
    const turn = (vehicle: Vehicle, name: string) => (vehicle as unknown as { nodeMotion(node: Partial<RigNode>): Quat | null }).nodeMotion({ name })!;
    const [mixer, blower, , trailer] = machines as [MediumFeedMixer, MediumStrawBlower, MilkTanker, LivestockHauler];
    const still = axisAngle([0, 1, 0], 0);
    for (const [vehicle, name] of [[mixer, "Auger"], [blower, "Chute"], [trailer, "Ramp"]] as const) {
        const { hold } = vehicle;
        vehicle.advance(1);
        const close = (a: Quat, b: Quat) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));
        close(turn(vehicle, name), still);
        hold.put(hold.good, hold.capacityOf(hold.good));
        for (let i = 0; i < 9; i++) vehicle.advance(0.5);
        hold.take(5);
        vehicle.advance(2);
        expect(turn(vehicle, name)).not.toEqual(still);
        for (let i = 0; i < 100; i++) vehicle.advance(0.5);
        if (name !== "Auger") close(turn(vehicle, name), still);
    }
    expect(cargoOf(mixer)!.use).toBe("feed");
    // Two augers turn against each other.
    const twin = new LargeFeedMixer();
    twin.advance(1);
    twin.hold.put("hay", 5000);
    for (let i = 0; i < 9; i++) twin.advance(0.1);
    const [front, rear] = [turn(twin, "Auger_Front"), turn(twin, "Auger_Rear")];
    expect(front[1]).not.toBe(0);
    expect(rear[1]).toBeCloseTo(-front[1], 9);
});
