import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import type { Point2 } from "../fields/geometry";
import { type Quat, rotate } from "./rig";
import {
    Baler,
    BaleTrailer,
    CombineHarvester,
    CompactCombine,
    Cultivator,
    DiscHarrow,
    Drill,
    Plough,
    SeedbedCultivator,
    SelfPropelledSprayer,
    Sprayer,
    Spreader,
    GrainTruck,
    Mower,
    Harvester,
    Header,
    HeaderWagon,
    Tractor,
    Trailer,
    Truck,
    UtilityTractor,
    Vehicle,
    WaterTanker,
    FeedMixer,
    LivestockTrailer,
    SemiTruck,
    ManureSpreader,
    StrawBlower,
    Tanker,
    VEHICLE_MODELS,
    WheelLoader,
    type Waypoint,
    buildRig,
} from ".";

test("every model is a Vehicle of its category, with the category's standard values", () => {
    const categories = { harvester: Harvester, tractor: Tractor, truck: Truck, trailer: Trailer, drill: Drill, header: Header, "header-wagon": HeaderWagon, plough: Plough, cultivator: Cultivator, "disc-harrow": DiscHarrow, seedbed: SeedbedCultivator, spreader: Spreader, sprayer: Sprayer, "self-propelled": SelfPropelledSprayer, mower: Mower, baler: Baler, "bale-trailer": BaleTrailer, "water-tanker": WaterTanker, "feed-mixer": FeedMixer, "straw-blower": StrawBlower, tanker: Tanker, "livestock-trailer": LivestockTrailer, "manure-spreader": ManureSpreader, loader: WheelLoader };
    const names = new Set<string>();
    for (const Model of VEHICLE_MODELS) {
        const vehicle = new Model();
        expect(vehicle).toBeInstanceOf(Vehicle);
        // Semi-trucks and their trailers are told apart in ./semis.test.ts.
        if (vehicle.category !== "semi-trailer" && !(vehicle instanceof SemiTruck)) expect(vehicle).toBeInstanceOf(categories[vehicle.category]);
        expect(vehicle.topSpeed).toBeGreaterThan(vehicle.workingSpeed);
        expect(vehicle.turnSpeed).toBeLessThanOrEqual(vehicle.topSpeed);
        names.add(vehicle.model);
    }
    expect(names.size).toBe(VEHICLE_MODELS.length);
    expect(new Set(VEHICLE_MODELS.map((M) => new M().category))).toEqual(
        new Set([...(Object.keys(categories) as (keyof typeof categories)[]), "semi-trailer"]),
    );

    // Category values reach the models, and a model overrides only what it sets.
    const combine = new CombineHarvester();
    const compact = new CompactCombine();
    expect(combine.harvestWidth).toBe(5); // its model's header width
    expect(compact.harvestWidth).toBe(4.5);
    expect(compact.topSpeed).toBe(combine.topSpeed);
    expect(compact.grainTankCapacity).toBeLessThan(combine.grainTankCapacity);
    expect(new UtilityTractor().power).toBeGreaterThan(0);
    expect(new GrainTruck().cargoCapacity).toBeGreaterThan(0);
    // Trucks are the fast road vehicles; harvesters the slowest.
    expect(new GrainTruck().topSpeed).toBeGreaterThan(new UtilityTractor().topSpeed);
    expect(new UtilityTractor().topSpeed).toBeGreaterThan(combine.topSpeed);
});

test("a harvester is drawn with a header as wide as its cut", () => {
    for (const harvester of [new CombineHarvester(), new CompactCombine()]) {
        const parts = harvester.parts();
        expect(parts.length).toBe(2);
        expect(parts[1]!.size[0]).toBe(harvester.harvestWidth);
        expect(parts[1]!.offset[2]).toBeGreaterThan(harvester.length / 2);
    }
});

/** Drive a vehicle along waypoints in fixed frames; record speeds, stretches and the time taken. */
function run(vehicle: Vehicle, route: Waypoint[], frame = 1 / 60) {
    const stretches: [Point2, Point2][] = [];
    vehicle.onMove = (from, to) => stretches.push([from, to]);
    vehicle.place([0, 0]);
    vehicle.drive(route);
    const speeds: { speed: number; position: Point2 }[] = [];
    let time = 0;
    while (vehicle.moving && time < 600) {
        vehicle.advance(frame);
        time += frame;
        speeds.push({ speed: vehicle.speed, position: vehicle.position });
    }
    return { stretches, speeds, time };
}

test("a vehicle speeds up, holds its top speed and stops at the end of its path", () => {
    const truck = new GrainTruck();
    const { speeds, time, stretches } = run(truck, [{ x: 0, z: 400 }]);
    expect(truck.moving).toBe(false);
    expect(truck.speed).toBe(0);
    expect(truck.position[1]).toBeCloseTo(400, 6);
    expect(truck.travelled).toBeCloseTo(400, 6);
    const top = Math.max(...speeds.map((s) => s.speed));
    expect(top).toBeLessThanOrEqual(truck.topSpeed + 1e-9);
    expect(top).toBeGreaterThan(truck.topSpeed * 0.99);
    // No faster than accelerating to top speed, cruising and braking allows.
    const v = truck.topSpeed;
    const accel = v / truck.acceleration;
    const brake = v / truck.braking;
    const cruise = (400 - (v * accel) / 2 - (v * brake) / 2) / v;
    // (Creeping at the very start and end gains a fraction of a second.)
    expect(time).toBeGreaterThan(accel + cruise + brake - 0.5);
    expect(time).toBeLessThan(accel + cruise + brake + 3);
    // onMove saw one continuous line.
    for (let i = 1; i < stretches.length; i++) expect(stretches[i]![0]).toEqual(stretches[i - 1]![1]);
    expect(stretches.reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0)).toBeCloseTo(400, 6);
});

test("vehicles slow to their turn speed for sharp corners and to working speed on work", () => {
    const tractor = new UtilityTractor();
    const { speeds } = run(tractor, [
        { x: 0, z: 150 },
        { x: 150, z: 150 },
        { x: 150, z: 300, working: true },
    ]);
    const near = (x: number, z: number, r: number) =>
        speeds.filter((s) => Math.hypot(s.position[0] - x, s.position[1] - z) < r).map((s) => s.speed);
    // Through the corner at (0, 150): slowed to turn speed, braking from well before it.
    expect(Math.min(...near(0, 150, 1))).toBeLessThanOrEqual(tractor.turnSpeed + 0.05);
    expect(Math.max(...near(0, 146, 0.5))).toBeLessThan(tractor.topSpeed * 0.6);
    // Fast on the straight between corners.
    expect(Math.max(...near(75, 150, 2))).toBeGreaterThan(tractor.topSpeed * 0.95);
    // The working stretch stays at working speed.
    const working = speeds.filter((s) => s.position[0] > 149.9 && s.position[1] > 160).map((s) => s.speed);
    expect(Math.max(...working)).toBeLessThanOrEqual(tractor.workingSpeed + 1e-9);
});

test("driving uses fuel by distance, and an empty tank stops the vehicle", () => {
    const tractor = new UtilityTractor();
    run(tractor, [{ x: 0, z: 1000 }]);
    expect(tractor.fuel).toBeCloseTo(tractor.fuelCapacity - tractor.fuelPerKm, 6);

    tractor.place([0, 0]);
    tractor.fuel = tractor.fuelPerKm * 0.1; // 100 m left
    tractor.drive([{ x: 0, z: 1000 }]);
    for (let i = 0; i < 6000 && tractor.moving && tractor.fuel > 0; i++) tractor.advance(1 / 60);
    expect(tractor.fuel).toBe(0);
    expect(tractor.position[1]).toBeGreaterThan(99);
    expect(tractor.position[1]).toBeLessThan(102);
});

test("the combine's model has the parts it animates, and wheels roll by their own radius", async () => {
    const scene = await loadGltf(new URL("../../public/models/combine.glb", import.meta.url));
    const rig = buildRig({
        nodes: scene.nodes,
        primitives: scene.instances.map((instance) => ({
            nodeIndex: scene.nodes.findIndex((node) => node.index === instance.nodeIndex),
        })) as never,
    });
    const combine = new CombineHarvester();
    const names = rig.nodes.map((node) => node.name);
    for (const name of [combine.reelNode, combine.headerAugerNode, combine.unloadingAugerNode])
        expect(names).toContain(name);
    const wheels = rig.nodes.filter((node) => /^wheel/i.test(node.name));
    expect(wheels).toHaveLength(4);
    // A wheel's hub height is its radius: every wheel stands on the ground.
    expect(wheels.find((w) => w.name === "Wheel_Front_L")!.radius).toBeCloseTo(0.735);
    expect(wheels.find((w) => w.name === "Wheel_Rear_L")!.radius).toBeCloseTo(0.465);
    expect(rig.primitiveNodes.every((i) => i >= 0 && i < rig.nodes.length)).toBe(true);
});

test("the tractor, truck and trailer models have rolling wheels, hinged beds and matching hitches", async () => {
    const load = async (path: string) => {
        const scene = await loadGltf(new URL(`../../public/${path}`, import.meta.url));
        const rig = buildRig({
            nodes: scene.nodes,
            primitives: scene.instances.map((instance) => ({
                nodeIndex: scene.nodes.findIndex((node) => node.index === instance.nodeIndex),
            })) as never,
        });
        const wheels = rig.nodes.filter((node) => /^wheel/i.test(node.name));
        // Every wheel hangs at a hub height that is a plausible radius, left ones on +x.
        for (const wheel of wheels) {
            expect(wheel.radius).toBeGreaterThan(0.4);
            expect(wheel.radius).toBeLessThan(0.9);
            expect(Math.sign(wheel.translation[0])).toBe(wheel.name.endsWith("_L") ? 1 : -1);
        }
        return { names: rig.nodes.map((node) => node.name), wheels, rig };
    };
    const tractor = await load(new UtilityTractor().asset);
    expect(tractor.wheels).toHaveLength(4);
    expect(tractor.names).toContain("Hitch");
    // Front wheels, which steer, are ahead of the rear ones.
    const z = (model: typeof tractor, name: string) => model.wheels.find((w) => w.name === name)!.translation[2];
    expect(z(tractor, "Wheel_Front_L")).toBeGreaterThan(z(tractor, "Wheel_Rear_L"));

    const truck = await load(new GrainTruck().asset);
    expect(truck.wheels).toHaveLength(6);
    expect(z(truck, "Wheel_Front_L")).toBeGreaterThan(z(truck, "Wheel_Mid_L"));
    const trailer = await load("models/trailer.glb");
    expect(trailer.wheels).toHaveLength(4);
    for (const { rig, names } of [truck, trailer]) {
        // The tailgate hangs from the bed, so it tips with it.
        expect(rig.nodes[names.indexOf("Tailgate")]!.parent).toBe(names.indexOf("Bed"));
    }
    // Both halves of the coupling are at one height.
    const height = (model: typeof tractor) => model.rig.nodes[model.names.indexOf("Hitch")]!.radius;
    expect(height(trailer)).toBeCloseTo(height(tractor), 6);
});

test("a combine's wheels roll and steer, its header turns while cutting, and its auger swings out", () => {
    const combine = new CombineHarvester().place([0, 0], 0);
    const node = (name: string, radius = 1) =>
        ({ name, parent: -1, translation: [0, 0, 0], rotation: [0, 0, 0, 1], scale: 1, radius }) as const;
    const motion = (name: string, radius?: number) =>
        (combine as unknown as { nodeMotion(n: unknown): number[] | null }).nodeMotion(node(name, radius));

    // Out along +z on the road, then a left turn (toward +x) into a working stretch.
    combine.drive([{ x: 0, z: 30 }, { x: 30, z: 30, working: true }]);
    combine.advance(4);
    expect(combine.reelAngle).toBe(0); // not cutting yet
    const rolled = combine.odometer;
    expect(rolled).toBeGreaterThan(5);
    // Wheel spin about x by distance / radius.
    const [sx, , , sw] = motion("Wheel_Front_L", 0.5)!;
    expect(Math.atan2(sx!, sw!) * 2).toBeCloseTo(angleWrap(rolled / 0.5), 4);

    let steered = 0;
    for (let i = 0; i < 400 && combine.moving; i++) {
        combine.advance(0.05);
        // The rear axle steers against the turn: right while the combine turns left.
        if (combine.steer > 0.1) {
            // Its axle (x) turns toward +z: a turn to the right, about y.
            const axle = rotate(motion("Wheel_Rear_R", 0.5) as Quat, [1, 0, 0]);
            expect(axle[2]).toBeGreaterThan(0.05);
            steered++;
        }
        // The front axle doesn't steer.
        expect(rotate(motion("Wheel_Front_R", 0.5) as Quat, [1, 0, 0])[2]).toBeCloseTo(0, 6);
    }
    expect(steered).toBeGreaterThan(0);
    expect(combine.moving).toBe(false);
    expect(combine.reelAngle).toBeGreaterThan(1);
    expect(combine.headerAugerAngle).toBeGreaterThan(combine.reelAngle);
    // Once stopped, the header winds down.
    const reel = combine.reelAngle;
    combine.advance(5);
    const settled = combine.reelAngle;
    combine.advance(5);
    expect(combine.reelAngle).toBe(settled);
    expect(settled - reel).toBeLessThan(combine.reelSpeed);

    // Unloading swings the auger a quarter turn out to the left, over a few seconds.
    expect(motion(combine.unloadingAugerNode)![1]).toBeCloseTo(0, 6);
    combine.unloading = true;
    combine.advance(1);
    expect(combine.augerOut).toBeGreaterThan(0.2);
    expect(combine.augerOut).toBeLessThan(0.5);
    combine.advance(5);
    expect(combine.augerOut).toBe(1);
    const [, ay, , aw] = motion(combine.unloadingAugerNode)!;
    expect(Math.atan2(ay!, aw!) * 2).toBeCloseTo(-Math.PI / 2, 6);
});

function angleWrap(a: number) {
    const half = a / 2;
    return Math.atan2(Math.sin(half), Math.cos(half)) * 2;
}
