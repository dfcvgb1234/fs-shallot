import { expect, test } from "bun:test";
import { CombineHarvester, GrainTrailer, GrainTruck, LargeCultivator, RowCropTractor, UtilityTractor, type Vehicle } from "../vehicles";
import { avoidBuildings, FlatStorage, isStore, contentsOf, fitsIn, MOST_COMPARTMENTS } from ".";
import type { Grain } from "../fields";

const grains = (storage: FlatStorage) => storage.compartments.map(({ holds, grain }) => [holds, Math.round(grain)]);
/** A storage with this in it: liters of each grain by compartment. */
function filled(...contents: [Grain, number][]): FlatStorage {
    const storage = new FlatStorage();
    storage.divide(contents.length);
    contents.forEach(([crop, liters], i) => expect(storage.compartments[i]!.putIn(crop, liters)).toBe(liters));
    return storage;
}

test("it holds 500,000 liters, in one to four compartments of the same size", () => {
    const storage = new FlatStorage();
    expect(storage.compartments.map((c) => c.capacity)).toEqual([500_000]);
    for (let count = 1; count <= MOST_COMPARTMENTS; count++) {
        expect(storage.divide(count)).toBe(true);
        const sizes = storage.compartments.map((c) => c.capacity);
        expect(sizes).toHaveLength(count);
        for (const size of sizes) expect(size).toBeCloseTo(500_000 / count, 6);
    }
    expect([storage.divide(0), storage.divide(5), storage.divide(1.5)]).toEqual([false, false, false]);
});

test("a compartment keeps to one grain until it is empty, and to the one it is kept for after that", () => {
    const storage = new FlatStorage();
    storage.divide(2);
    const [first, second] = storage.compartments;
    first!.receive(100, "wheat");
    expect([first!.holds, first!.accepts("wheat"), first!.accepts("barley")]).toEqual(["wheat", true, false]);
    expect([second!.accepts("wheat"), second!.accepts("barley")]).toEqual([true, true]);
    second!.reserved = "barley";
    expect([second!.accepts("wheat"), second!.accepts("barley"), second!.spaceFor("wheat")]).toEqual([false, true, 0]);
    first!.reserved = "wheat";
    expect(first!.takeOut("wheat", 200)).toBe(100);
    expect([first!.holds, first!.accepts("barley")]).toEqual([null, false]);
});

test("no grain is lost or mixed when it is divided otherwise", () => {
    const storage = filled(["wheat", 200_000], ["barley", 30_000]);
    expect(storage.divide(4)).toBe(true);
    expect(grains(storage)).toEqual([["wheat", 125_000], ["wheat", 75_000], ["barley", 30_000], [null, 0]]);
    expect(storage.divide(2)).toBe(true);
    expect(grains(storage)).toEqual([["wheat", 200_000], ["barley", 30_000]]);
    // Two full of the same are one full one.
    const full = filled(["maize", 250_000], ["maize", 250_000]);
    expect(full.divide(1)).toBe(true);
    expect(grains(full)).toEqual([["maize", 500_000]]);
});

test("it can't be divided in what its grain, and what is kept for others, doesn't go in", () => {
    const storage = filled(["wheat", 200_000], ["barley", 200_000]);
    expect(storage.fitProblem(1)).toBe("The grain in it takes up 2 compartments of that size");
    expect(storage.fitProblem(3)).toBe("The grain in it takes up 4 compartments of that size");
    expect(storage.fitProblem(4)).toBeNull();
    expect(storage.divide(3)).toBe(false);
    expect(grains(storage)).toEqual([["wheat", 200_000], ["barley", 200_000]]);

    const kept = filled(["wheat", 1000], ["barley", 1000], ["rye", 0]);
    kept.compartments[2]!.reserved = "rye";
    kept.compartments[0]!.reserved = "wheat";
    expect(kept.fitProblem(2)).toBe("It takes 3 compartments of that size for the grain in it and what is kept free");
    expect(kept.divide(4)).toBe(true);
    expect(kept.compartments.map((c) => c.reserved)).toEqual(["wheat", null, "rye", null]);
});

test("its compartments stand side by side in it, clear of its parking space, wherever it is", () => {
    const storage = Object.assign(new FlatStorage(), { position: [40, -20], heading: 0.7, floor: 3, id: 9, name: "Barn" });
    for (const count of [1, 2, 3, 4]) {
        storage.divide(count);
        const { compartments } = storage;
        const at = compartments.map((c) => storage.toLocal(...c.position)[0]);
        for (const [i, x] of at.entries()) {
            expect(Math.abs(x - (-15 + (i + 0.5) * (24 / count)))).toBeLessThan(1e-9);
            expect([compartments[i]!.floor, compartments[i]!.heading, compartments[i]!.id]).toEqual([3, 0.7, 9]);
            expect(storage.contains(...compartments[i]!.position)).toBe(true);
            expect(storage.bayAt(...compartments[i]!.position)).toBe(-1);
        }
        expect(storage.look).toBe(count);
    }
    expect(storage.compartments[1]!.name).toBe("Barn, compartment 2");
    expect(storage.bayAt(...storage.bayPose(0).at)).toBe(0);
    // Vehicles are loaded in front of either end, and not in front of a compartment.
    expect(storage.loadingPlaces.map((p) => Math.round(storage.toLocal(...p.position)[0]))).toEqual([17, -17]);
});

test("it counts what is in all its compartments, but is no store of its own", () => {
    const storage = filled(["wheat", 1000], ["wheat", 500], ["rye", 20]);
    expect(isStore(storage)).toBe(false);
    const contents = contentsOf(storage)!;
    expect([contents.stockOf("wheat"), contents.stockOf("rye"), contents.stockOf("oats")]).toEqual([1500, 20, 0]);
});

test("its parking space takes a tractor, and nothing that has no business there", () => {
    const storage = new FlatStorage();
    expect(storage.bays).toEqual([null]);
    const goes = (vehicle: Vehicle) => fitsIn(storage, vehicle);
    expect([new UtilityTractor(), new RowCropTractor()].map(goes)).toEqual([true, true]);
    expect([new GrainTruck(), new GrainTrailer(), new CombineHarvester(), new LargeCultivator()].map(goes)).toEqual([false, false, false, false]);
});

test("a truck and a tractor with a trailer back up to any compartment from any side without driving through the walls", () => {
    for (const make of [() => new GrainTruck(), () => new UtilityTractor()])
        for (const count of [1, 4])
            for (const n of [0, count - 1])
                for (let i = 0; i < 12; i++) {
                    const storage = Object.assign(new FlatStorage(), { position: [10, 5], heading: 1.1 });
                    storage.divide(count);
                    const compartment = storage.compartments[n]!;
                    const vehicle = make();
                    if (vehicle instanceof UtilityTractor) vehicle.couple(new GrainTrailer());
                    const tail: Vehicle = vehicle instanceof UtilityTractor ? vehicle.implement! : vehicle;
                    const a = (i / 12) * Math.PI * 2;
                    const from = [10 + Math.sin(a) * 60, 5 + Math.cos(a) * 60] as [number, number];
                    vehicle.place(from, a + Math.PI);
                    vehicle.drive(avoidBuildings([storage], from, compartment.dock(from, vehicle.length, vehicle.towed)));
                    for (let seconds = 0; vehicle.moving && seconds < 600; seconds += 0.05) {
                        vehicle.advance(0.05);
                        for (const v of new Set([vehicle, tail]))
                            for (const x of [-1.2, 1.2])
                                for (const z of [-0.5, 0, 0.5]) {
                                    const at = v.toWorld(x, z * v.length);
                                    if (!storage.contains(...at)) continue;
                                    // Only in through the open front, and no further than it has to.
                                    const [lx, lz] = compartment.toLocal(...at);
                                    expect(lz).toBeGreaterThan(6.5);
                                    expect(Math.abs(lx)).toBeLessThan(compartment.width / 2);
                                }
                    }
                    const [x, z] = compartment.toLocal(...tail.toWorld(0, -tail.length / 2));
                    expect(Math.abs(x)).toBeLessThan(0.1);
                    expect(z).toBeCloseTo(7, 1);
                }
});
