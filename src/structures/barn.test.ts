import { expect, test } from "bun:test";
import { CombineHarvester, GrainTruck, REVERSE_SPEED, SHOP } from "../vehicles";
import { VehicleBarn } from "./barn";

function barnAt(x: number, z: number, heading: number): VehicleBarn {
    const barn = new VehicleBarn();
    barn.position = [x, z];
    barn.heading = heading;
    return barn;
}

test("a barn's bays sit side by side inside it, with aprons out in front", () => {
    const barn = barnAt(40, -20, Math.PI / 3);
    expect(barn.bays).toHaveLength(4);
    const front: [number, number] = [Math.sin(barn.heading), Math.cos(barn.heading)];
    const centers = barn.bays.map((_, i) => barn.bayPose(i).at);
    for (const [i, at] of centers.entries()) {
        expect(barn.contains(at[0], at[1])).toBe(true);
        expect(barn.bayPose(i).heading).toBe(barn.heading);
        const apron = barn.apron(i, 11.4);
        expect(barn.contains(apron[0], apron[1])).toBe(false);
        // The apron is straight out in front of its bay.
        const out = [apron[0] - at[0], apron[1] - at[1]];
        expect((out[0]! * front[0] + out[1]! * front[1]) / Math.hypot(out[0]!, out[1]!)).toBeCloseTo(1, 6);
        if (i > 0) expect(Math.hypot(at[0] - centers[i - 1]![0], at[1] - centers[i - 1]![1])).toBeCloseTo(barn.bayWidth);
    }
    // The footprint's corners are the barn's corners.
    for (const [x, z] of barn.footprint()) expect(barn.contains(x, z, 0.01)).toBe(true);
    expect(barn.contains(barn.position[0], barn.position[1])).toBe(true);
});

test("the shop sells every category, with three sizes of tractor, combine, sprayer, baler and nearly every other tool", () => {
    expect(new Set(SHOP.map((M) => new M().category))).toEqual(new Set(["harvester", "tractor", "truck", "trailer", "semi-trailer", "drill", "header", "plough", "cultivator", "disc-harrow", "seedbed", "spreader", "sprayer", "self-propelled", "mower", "baler", "bale-trailer", "water-tanker", "feed-mixer", "straw-blower", "tanker", "livestock-trailer", "manure-spreader", "loader"]));
    // A machine with something more on it is a choice made as it is bought.
    const count = (category: string) => SHOP.map((M) => new M()).filter((v) => v.category === category && v.optionOf === null).length;
    expect([count("tractor"), count("harvester"), count("header")]).toEqual([3, 3, 2]);
    for (const kind of ["plough", "cultivator", "disc-harrow", "seedbed", "spreader", "baler", "trailer", "mower", "water-tanker", "feed-mixer", "straw-blower", "tanker", "livestock-trailer", "manure-spreader"]) expect(count(kind)).toBe(3);
    expect([count("truck"), count("semi-trailer")]).toEqual([3, 4]);
    // Three more sprayers drive themselves.
    expect([count("sprayer"), count("self-propelled")]).toEqual([2, 3]);
});

test("vehicles leave a bay forwards and reverse back into it, ending parked facing out", () => {
    const barn = barnAt(0, 0, 0.4);
    for (const Model of [CombineHarvester, GrainTruck]) {
        const vehicle = new Model();
        const { at, heading } = barn.bayPose(2);
        vehicle.place(at, heading);
        // Out to the apron, off to a point 60 m away, and back in.
        const apron = barn.apron(2, vehicle.length);
        vehicle.drive([...barn.leaveBay(2, vehicle.length), { x: apron[0] + 40, z: apron[1] + 45 }]);
        for (let i = 0; i < 2000 && vehicle.moving; i++) vehicle.advance(0.05);
        expect(vehicle.moving).toBe(false);
        vehicle.drive([{ x: apron[0] + 5, z: apron[1] + 10 }, ...barn.enterBay(2, vehicle.length)]);
        let reversed = 0;
        for (let i = 0; i < 4000 && vehicle.moving; i++) {
            const point = vehicle.path[vehicle.target];
            vehicle.advance(0.05);
            if (point?.reverse) {
                reversed++;
                expect(vehicle.speed).toBeLessThanOrEqual(REVERSE_SPEED + 1e-9);
            }
        }
        expect(vehicle.moving).toBe(false);
        expect(reversed).toBeGreaterThan(0);
        expect(Math.hypot(vehicle.position[0] - at[0], vehicle.position[1] - at[1])).toBeLessThan(1e-6);
        // Reversed in, so it faces out of the bay again.
        expect(Math.cos(vehicle.heading - heading)).toBeCloseTo(1, 6);
    }
});

test("a waypoint's speed cap holds the vehicle to it", () => {
    const vehicle = new GrainTruck().place([0, 0]);
    vehicle.drive([{ x: 0, z: 300, maxSpeed: 5 }]);
    let fastest = 0;
    while (vehicle.moving) {
        vehicle.advance(0.1);
        fastest = Math.max(fastest, vehicle.speed);
    }
    expect(fastest).toBeLessThanOrEqual(5 + 1e-9);
    expect(fastest).toBeGreaterThan(4.9);
});
