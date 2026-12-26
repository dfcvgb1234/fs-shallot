import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { Silo, VehicleBarn } from "../structures";
import { GrainTrailer, GrainTruck, UtilityTractor, type Vehicle } from "../vehicles";
import { angleDelta } from "../vehicles/rig";

/** Drive to the end of the path (or a stop), checking `each` 0.05 s step. */
function run(vehicle: Vehicle, each: () => void = () => {}, limit = 600): number {
    let seconds = 0;
    for (; vehicle.moving && !(vehicle.holding && vehicle.speed === 0) && seconds < limit; seconds += 0.05) {
        vehicle.advance(0.05);
        each();
    }
    return seconds;
}

const pair = () => {
    const tractor = new UtilityTractor();
    const trailer = new GrainTrailer();
    expect(tractor.couple(trailer)).toBe(true);
    return { tractor, trailer };
};
/** meters between the tractor's pin and the trailer's drawbar eye */
const gap = (tractor: UtilityTractor, trailer: GrainTrailer) => {
    const a = tractor.toWorld(tractor.hitch[0], tractor.hitch[2]);
    const b = trailer.toWorld(trailer.drawbar[0], trailer.drawbar[2]);
    return Math.hypot(a[0] - b[0], a[1] - b[1]);
};

test("the drawbar pin and eye are where the models have them", async () => {
    const { tractor, trailer } = pair();
    for (const [vehicle, point] of [[tractor, tractor.hitch], [trailer, trailer.drawbar]] as const) {
        const scene = await loadGltf(new URL(`../../public/${vehicle.asset}`, import.meta.url));
        const hitch = scene.nodes.find((node) => node.name === "Hitch")!;
        point.forEach((v, i) => expect(hitch.translation[i]).toBeCloseTo(v, 2));
    }
    // One trailer to a tractor.
    expect(tractor.couple(new GrainTrailer())).toBe(false);
});

test("a towed trailer stays on the hitch, cuts corners, never folds up, and straightens out", () => {
    const { tractor, trailer } = pair();
    tractor.place([0, 0], 0);
    expect(gap(tractor, trailer)).toBeLessThan(1e-9);
    expect(trailer.position[1]).toBeCloseTo(-6.02, 2);
    tractor.drive([
        { x: 0, z: 30 },
        { x: 30, z: 30 },
        { x: 30, z: 0 },
        { x: 5, z: 25 },
        { x: -60, z: 25 },
    ]);
    let worst = 0;
    let fold = 0;
    let inside = 0;
    let last = trailer.heading;
    let snap = 0;
    run(tractor, () => {
        worst = Math.max(worst, gap(tractor, trailer));
        fold = Math.max(fold, Math.abs(angleDelta(tractor.shownHeading, trailer.heading)));
        snap = Math.max(snap, Math.abs(angleDelta(last, trailer.heading)));
        last = trailer.heading;
        // The first corner is a right angle at (0, 30): the trailer's wheels pass inside it.
        if (trailer.position[0] < 15 && trailer.position[1] > 10 && trailer.position[1] < 29.9) inside = Math.max(inside, trailer.position[0]);
    });
    expect(worst).toBeLessThan(1e-6);
    expect(fold).toBeLessThan(1.3);
    expect(fold).toBeGreaterThan(0.5);
    expect(inside).toBeGreaterThan(1);
    // It turns, rather than jumping to a new heading.
    expect(snap).toBeLessThan(0.2);
    expect(Math.abs(angleDelta(tractor.shownHeading, trailer.heading))).toBeLessThan(0.02);
    expect(trailer.odometer).toBeGreaterThan(100);
});

test("a tractor and trailer fit in a bay, and reverse into it in line", () => {
    const barn = new VehicleBarn();
    barn.position = [40, -20];
    barn.heading = 0.7;
    const { tractor, trailer } = pair();
    const { at, heading } = barn.bayPose(1, tractor.towed);
    tractor.place(at, heading);
    const inside = () => {
        const [, front] = barn.toLocal(...tractor.toWorld(0, tractor.length / 2));
        const [x, back] = barn.toLocal(...trailer.toWorld(0, -trailer.length / 2));
        expect(front).toBeLessThan(barn.depth / 2);
        expect(back).toBeGreaterThan(-barn.depth / 2 + 0.3);
        return x;
    };
    const parked = inside();
    const apron = barn.apron(1, tractor.length, tractor.towed);
    // Clear of the building at the apron.
    tractor.drive(barn.leaveBay(1, tractor.length, tractor.towed));
    run(tractor);
    expect(barn.contains(...trailer.toWorld(0, -trailer.length / 2))).toBe(false);
    tractor.drive([{ x: apron[0] + 50, z: apron[1] + 10 }, { x: apron[0] + 20, z: apron[1] + 40 }, ...barn.enterBay(1, tractor.length, tractor.towed)]);
    let side = 0;
    run(tractor, () => {
        // While any of the trailer is in the barn it is within the bay's posts.
        for (const [x, z] of [[1.32, -2.6], [-1.32, -2.6], [1.32, 2.4], [-1.32, 2.4]] as const) {
            const [bx, bz] = barn.toLocal(...trailer.toWorld(x, z));
            if (Math.abs(bz) < barn.depth / 2) side = Math.max(side, Math.abs(bx - parked));
        }
    });
    expect(side).toBeGreaterThan(1.3);
    expect(side).toBeLessThan(barn.bayWidth / 2 - 0.3);
    expect(inside()).toBeCloseTo(parked, 1);
    expect(Math.abs(angleDelta(tractor.shownHeading, trailer.heading))).toBeLessThan(0.02);
});

test("a truck and a trailer reverse up to a silo's grate from any side without driving into it", () => {
    for (const make of [() => new GrainTruck(), () => pair().tractor])
        for (let i = 0; i < 12; i++) {
            const silo = new Silo();
            silo.position = [10, 5];
            silo.heading = 1.1;
            const vehicle = make();
            const tail = vehicle instanceof UtilityTractor ? vehicle.trailer! : vehicle;
            const a = (i / 12) * Math.PI * 2;
            const from = [10 + Math.sin(a) * 60, 5 + Math.cos(a) * 60] as [number, number];
            vehicle.place(from, a + Math.PI);
            vehicle.drive(silo.dock(from, vehicle.length, vehicle.towed));
            let near = Infinity;
            run(vehicle, () => {
                for (const v of new Set([vehicle, tail]))
                    for (const x of [-1.3, 0, 1.3])
                        for (const z of [-0.5, 0, 0.5])
                            near = Math.min(near, Math.hypot(...silo.toLocal(...v.toWorld(x, z * v.length))));
            });
            expect(near).toBeGreaterThan(3.4);
            const [x, z] = silo.toLocal(...tail.toWorld(0, -tail.length / 2));
            expect(Math.abs(x)).toBeLessThan(0.1);
            expect(z).toBeCloseTo(silo.grateZ + 0.7, 1);
        }
});

test("a bed empties as it tips, and comes down again", () => {
    for (const { bed } of [new GrainTruck(), new GrainTrailer()]) {
        expect(bed.capacity).toBeGreaterThan(10_000);
        bed.load = bed.capacity;
        bed.tick(0.05);
        expect(bed.flow).toBe(0);
        expect(bed.spread).toBe(1);
        bed.raised = true;
        let seconds = 0;
        while (bed.load > 0 && seconds < 200) {
            bed.tick(0.05);
            bed.load = Math.max(0, bed.load - bed.flow * 0.05);
            seconds += 0.05;
            expect(bed.spread).toBeGreaterThan(0);
        }
        expect(seconds).toBeGreaterThan(20);
        expect(seconds).toBeLessThan(90);
        bed.raised = false;
        for (let t = 0; t < 10; t += 0.05) bed.tick(0.05);
        expect(bed.tip).toBe(0);
    }
});

test("a vehicle stops at a given waypoint, holds with its path kept, and drives on", () => {
    const truck = new GrainTruck();
    truck.place([0, 0], 0);
    truck.drive([{ x: 0, z: 50 }, { x: 0, z: 100 }]);
    truck.stopAt = 1;
    run(truck);
    expect(truck.holding).toBe(true);
    expect(truck.position).toEqual([0, 50]);
    expect(truck.moving).toBe(true);
    truck.advance(5);
    expect(truck.position).toEqual([0, 50]);
    truck.holding = false;
    truck.advance(4);
    // Held on the move, it brakes rather than stopping dead.
    truck.holding = true;
    const before = truck.position[1];
    run(truck);
    expect(truck.position[1] - before).toBeGreaterThan(0.5);
    truck.holding = false;
    run(truck);
    expect(truck.position).toEqual([0, 100]);
});
