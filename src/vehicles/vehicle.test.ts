import { expect, test } from "bun:test";
import type { Point2 } from "../fields/geometry";
import {
    CombineHarvester,
    CompactCombine,
    FuelBowser,
    GrainTruck,
    Harvester,
    Support,
    Tractor,
    Truck,
    UtilityTractor,
    Vehicle,
    VEHICLE_MODELS,
    type Waypoint,
} from ".";

test("every model is a Vehicle of its category, with the category's standard values", () => {
    const categories = { harvester: Harvester, tractor: Tractor, truck: Truck, support: Support };
    const names = new Set<string>();
    for (const Model of VEHICLE_MODELS) {
        const vehicle = new Model();
        expect(vehicle).toBeInstanceOf(Vehicle);
        expect(vehicle).toBeInstanceOf(categories[vehicle.category]);
        expect(vehicle.topSpeed).toBeGreaterThan(vehicle.workingSpeed);
        expect(vehicle.turnSpeed).toBeLessThanOrEqual(vehicle.topSpeed);
        names.add(vehicle.model);
    }
    expect(names.size).toBe(VEHICLE_MODELS.length);
    expect(new Set(VEHICLE_MODELS.map((M) => new M().category))).toEqual(
        new Set(["harvester", "tractor", "truck", "support"]),
    );

    // Category values reach the models, and a model overrides only what it sets.
    const combine = new CombineHarvester();
    const compact = new CompactCombine();
    expect(combine.harvestWidth).toBe(6);
    expect(compact.harvestWidth).toBe(4.5);
    expect(compact.topSpeed).toBe(combine.topSpeed);
    expect(compact.grainTankCapacity).toBeLessThan(combine.grainTankCapacity);
    expect(new UtilityTractor().power).toBeGreaterThan(0);
    expect(new GrainTruck().cargoCapacity).toBeGreaterThan(0);
    expect(new FuelBowser().supplyCapacity).toBeGreaterThan(0);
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
    const bowser = new FuelBowser();
    run(bowser, [{ x: 0, z: 1000 }]);
    expect(bowser.fuel).toBeCloseTo(bowser.fuelCapacity - bowser.fuelPerKm, 6);

    bowser.place([0, 0]);
    bowser.fuel = bowser.fuelPerKm * 0.1; // 100 m left
    bowser.drive([{ x: 0, z: 1000 }]);
    for (let i = 0; i < 6000 && bowser.moving && bowser.fuel > 0; i++) bowser.advance(1 / 60);
    expect(bowser.fuel).toBe(0);
    expect(bowser.position[1]).toBeGreaterThan(99);
    expect(bowser.position[1]).toBeLessThan(102);
});
