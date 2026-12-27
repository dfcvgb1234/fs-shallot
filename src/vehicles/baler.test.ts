import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { BALE_KINDS } from "../bales/stack";
import { vehiclePrice } from "../economy/prices";
import { fitsIn, LargeCarport, LargeSpace } from "../structures";
import { Baler, BaleTrailer, buildRig, FlatBaleTrailer, LargeBaler, LargeCombine, MediumBaler, RowCropTractor, SelfLoadingBaleTrailer, SmallBaler, TrackedTractor, UtilityTractor, vehicleStats } from ".";

const balers = [new SmallBaler(), new MediumBaler(), new LargeBaler()];
const trailers = [new SelfLoadingBaleTrailer(), new FlatBaleTrailer()];

test("each model has its drawbar, wheels and moving parts where the class has them", async () => {
    for (const machine of [...balers, ...trailers]) {
        const { nodes, meshes } = await loadGltf(new URL(`../../public/${machine.asset}`, import.meta.url));
        const rig = buildRig({ nodes, primitives: [] });
        const node = (name: string) => rig.nodes.find((n) => n.name === name);
        machine.drawbar.forEach((v, i) => expect(node("Hitch")!.translation[i]!).toBeCloseTo(v, 3));
        const wheels = rig.nodes.filter((n) => /^wheel/i.test(n.name));
        expect(wheels.reduce((sum, w) => sum + w.translation[2], 0) / wheels.length).toBeCloseTo(machine.axle, 1);
        expect(meshes.length).toBeGreaterThan(5);
        if (machine instanceof Baler) {
            expect(node("Pickup")!.translation[2]).toBeCloseTo(machine.pickupAt, 3);
            // It runs behind the middle of the tractor, along the row.
            expect(node("Pickup")!.translation[0]).toBe(0);
            for (const name of ["Flywheel", "Chute"]) expect(node(name)).toBeDefined();
        }
        if (machine instanceof SelfLoadingBaleTrailer) for (const name of ["Arm", "Bed"]) expect(node(name)).toBeDefined();
    }
});

test("balers get wider, heavier and dearer, press bigger bales, and need stronger tractors", () => {
    for (const [a, b] of [[balers[0]!, balers[1]!], [balers[1]!, balers[2]!]] as const) {
        expect(b.pickupWidth).toBeGreaterThan(a.pickupWidth);
        expect(b.mass).toBeGreaterThan(a.mass);
        expect(b.bale.mass).toBeGreaterThan(a.bale.mass);
        expect(b.powerNeeded).toBeGreaterThan(a.powerNeeded);
        expect(vehiclePrice(b).cost).toBeGreaterThan(vehiclePrice(a).cost);
    }
    expect(balers.map((b) => b.bales)).toEqual([...BALE_KINDS]);
    const tractors = [new UtilityTractor(), new RowCropTractor(), new TrackedTractor()];
    expect(balers.map((b) => tractors.map((t) => t.canTow(b)))).toEqual([[true, true, true], [true, true, true], [false, true, true]]);
    for (const trailer of trailers) expect(tractors.map((t) => t.canTow(trailer))).toEqual([true, true, true]);
    for (const machine of [...balers, ...trailers]) expect(new LargeCombine().canTow(machine)).toBe(false);
    expect(vehicleStats(balers[2]!)[1]!.rows).toContainEqual(["Power needed", "200 hp"]);
});

test("all of them fit a large space, open or covered", () => {
    for (const machine of [...balers, ...trailers]) for (const Type of [LargeSpace, LargeCarport]) expect(fitsIn(new Type(), machine)).toBe(true);
});

test("a tractor bales at the baler's speed, with the pickup down in the rows only", () => {
    const tractor = new RowCropTractor().place([0, 0]);
    const baler = balers[2]!;
    expect(tractor.couple(baler)).toBe(true);
    tractor.drive([{ x: 0, z: 30 }, { x: 0, z: 200, working: true }]);
    let most = 0;
    while (tractor.moving) {
        tractor.advance(0.1);
        if (tractor.target === 1) most = Math.max(most, tractor.speed);
    }
    expect(most).toBeCloseTo(baler.workingSpeed, 3);
    tractor.uncouple();
});

test("a trailer takes bales of one size at a time, up to what it carries", () => {
    for (const trailer of trailers as BaleTrailer[])
        for (const kind of BALE_KINDS) {
            trailer.count = 0;
            expect(trailer.roomFor(kind)).toBeGreaterThan(20);
            trailer.kind = kind;
            trailer.count = trailer.capacity();
            expect(trailer.load).toBeLessThanOrEqual(trailer.cargoCapacity);
            expect(trailer.balePoses()).toHaveLength(trailer.count);
            for (const other of BALE_KINDS) expect(trailer.roomFor(other)).toBe(0);
        }
});

test("the loading arm slides out, turns a bale over onto the bed, and is stowed again", () => {
    const trailer = new SelfLoadingBaleTrailer().place([0, 0]);
    expect(trailer.ready).toBe(true);
    trailer.collecting = true;
    expect(trailer.ready).toBe(false);
    trailer.advance(3);
    expect(trailer.ready).toBe(true);
    trailer.pickUp("medium");
    const [x, y] = trailer.balePoses()[0]!.translation;
    // It starts where it lay, beside the trailer.
    expect(x).toBeCloseTo(trailer.reach[0], 5);
    expect(y).toBeLessThan(0.7);
    trailer.advance(1);
    expect(trailer.balePoses()[0]!.translation[1]).toBeGreaterThan(1.2);
    expect(trailer.ready).toBe(false);
    trailer.advance(3);
    expect(trailer.ready).toBe(true);
    expect(Math.abs(trailer.balePoses()[0]!.translation[0])).toBeLessThan(1.2);
    trailer.collecting = false;
    trailer.advance(3);
    expect(trailer.armOut).toBe(0);
});
