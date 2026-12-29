import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { fitsIn, LargeSpace, Silo } from "../structures";
import { angleDelta } from "./rig";
import { BoxSemiTrailer, buildRig, cargoOf, FlatBaleTrailer, type Implement, LargeSemiTruck, LongGrainSemiTrailer, MediumCombine, MilkSemiTrailer, SemiTruck, SHOP, ShortGrainSemiTrailer, SmallSemiTruck, TrackedTractor, Tractor, Trailer } from ".";

const TRAILERS = [ShortGrainSemiTrailer, LongGrainSemiTrailer, MilkSemiTrailer, BoxSemiTrailer];
const PAIRS = [SmallSemiTruck, LargeSemiTruck].flatMap((Truck) => TRAILERS.filter((Type) => new Truck().canTow(new Type())).map((Type) => [Truck, Type] as const));

function coupled([Truck, Type]: (typeof PAIRS)[number]): { truck: SemiTruck; trailer: Implement } {
    const [truck, trailer] = [new Truck(), new Type()];
    expect(truck.couple(trailer)).toBe(true);
    return { truck, trailer };
}

test("semi-trucks pull semi-trailers alone, the small one all but the long tipper, and tractors pull none", () => {
    const machines = SHOP.map((Model) => new Model());
    const takes = (truck: SemiTruck) => machines.filter((v) => "coupling" in v && truck.canTow(v)).map((v) => v.model);
    expect(takes(new LargeSemiTruck())).toEqual(TRAILERS.map((Type) => new Type().model));
    expect(takes(new SmallSemiTruck())).toEqual(["Short grain semi-trailer", "Milk semi-trailer", "Box semi-trailer"]);
    for (const tractor of machines.filter((v) => v instanceof Tractor)) for (const Type of TRAILERS) expect(tractor.canTow(new Type())).toBe(false);
});

test("each carries its own kind of goods", () => {
    const holds = (Type: (typeof TRAILERS)[number]) => (["wheat", "milk", "flour", "straw", "water"] as const).map((good) => cargoOf(new Type())!.capacityOf(good));
    expect(holds(ShortGrainSemiTrailer)).toEqual([25_974, 0, 0, 0, 0]);
    expect(holds(LongGrainSemiTrailer)).toEqual([40_260, 0, 0, 0, 0]);
    expect(holds(MilkSemiTrailer)).toEqual([0, 24_000, 0, 0, 0]);
    expect(holds(BoxSemiTrailer)).toEqual([0, 0, 22_000, 0, 0]);
    const { truck, trailer } = coupled([LargeSemiTruck, LongGrainSemiTrailer]);
    expect(cargoOf(truck)).toBe(cargoOf(trailer));
    // The grain falls into it over its sides.
    expect(trailer.height).toBeLessThan(new MediumCombine().spout[1]);
});

test("their models have the pin, wheels, legs and bed where the vehicles have them", async () => {
    for (const Model of [SmallSemiTruck, LargeSemiTruck, ...TRAILERS]) {
        const vehicle = new Model();
        const { nodes } = buildRig({ nodes: (await loadGltf(new URL(`../../public/${vehicle.asset}`, import.meta.url))).nodes, primitives: [] });
        const at = (name: string) => nodes.find((node) => node.name === name)!.translation;
        const pin = vehicle instanceof SemiTruck ? vehicle.hitch : (vehicle as Implement).drawbar;
        pin.forEach((v, i) => expect(at("Hitch")[i]).toBeCloseTo(v, 3));
        expect(nodes.filter((node) => node.name.startsWith("Wheel")).length).toBe(vehicle.parts().filter((part) => part.size[1] === 1).length);
        if (vehicle instanceof SemiTruck) continue;
        const wheels = nodes.filter((node) => node.name.startsWith("Wheel"));
        expect(wheels.reduce((sum, node) => sum + node.translation[2], 0) / wheels.length).toBeCloseTo((vehicle as Implement).axle, 3);
        // The legs stand on the ground until it is taken along.
        const legs = nodes.find((node) => node.name === "Legs")!;
        expect(vehicle.nodeShift(legs)![1]).toBe(0);
        new LargeSemiTruck().couple(vehicle as Implement);
        vehicle.advance(3);
        expect(vehicle.nodeShift(legs)![1]).toBeGreaterThan(0.3);
        if (vehicle instanceof Trailer) expect(at("Bed")[2] + vehicle.space.to).toBeLessThan(vehicle.length / 2);
    }
});

test("a semi-trailer stays on the plate, never folds up, and comes into line again", () => {
    for (const pair of PAIRS) {
        const { truck, trailer } = coupled(pair);
        truck.place([0, 0], 0);
        truck.drive([{ x: 0, z: 40 }, { x: 40, z: 40 }, { x: 40, z: 0 }, { x: -60, z: 0 }]);
        while (truck.moving) {
            truck.advance(0.05);
            const [a, b] = [truck.toWorld(0, truck.hitch[2]), trailer.toWorld(0, trailer.drawbar[2])];
            expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-6);
            expect(Math.abs(angleDelta(truck.shownHeading, trailer.heading))).toBeLessThan(1.3);
        }
        expect(Math.abs(angleDelta(truck.shownHeading, trailer.heading))).toBeLessThan(0.02);
    }
});

test("a semi-truck needs no more room in front of a space than a tractor with a bale trailer", () => {
    const space = new LargeSpace();
    const farthest = ({ length, towed }: SemiTruck | Tractor) => Math.max(...space.enterBay(0, length, towed).map(({ x, z }) => space.toLocal(x, z)[1]));
    const tractor = new TrackedTractor();
    tractor.couple(new FlatBaleTrailer());
    for (const pair of PAIRS) expect(farthest(coupled(pair).truck)).toBeLessThan(farthest(tractor) + 1);
});

test("a semi-truck backs its trailer into a large space, between its sides, and up to a silo from any side", () => {
    for (const pair of PAIRS) {
        const { truck, trailer } = coupled(pair);
        const corners = [-1, 1].flatMap((x) => [-0.5, 0, 0.5].map((z) => [(x * trailer.width) / 2, z * trailer.length] as const));
        const space = new LargeSpace();
        space.position = [40, -20];
        space.heading = 0.7;
        expect(fitsIn(space, trailer)).toBe(true);
        const [ax, az] = space.apron(0, truck.length, truck.towed);
        truck.place([ax + 55, az + 5], 0.7);
        truck.drive([{ x: ax + 50, z: az + 10 }, { x: ax + 20, z: az + 40 }, ...space.enterBay(0, truck.length, truck.towed, truck.reachTo(trailer))]);
        let side = 0;
        while (truck.moving) {
            truck.advance(0.05);
            for (const corner of corners) {
                const [x, z] = space.toLocal(...trailer.toWorld(...corner));
                if (Math.abs(z) < space.depth / 2) side = Math.max(side, Math.abs(x));
            }
        }
        expect(side).toBeLessThan(space.bayWidth / 2 - 0.3);
        expect(Math.hypot(trailer.position[0] - 40, trailer.position[1] + 20)).toBeLessThan(0.1);
        expect(Math.abs(angleDelta(space.heading, trailer.heading))).toBeLessThan(0.02);
        for (let i = 0; i < 12; i++) {
            const silo = new Silo();
            silo.position = [10, 5];
            silo.heading = 1.1;
            const a = (i / 12) * Math.PI * 2;
            const from = [10 + Math.sin(a) * 70, 5 + Math.cos(a) * 70] as [number, number];
            truck.place(from, a + Math.PI);
            truck.drive(silo.dock(from, truck.length, truck.towed));
            let near = Infinity;
            while (truck.moving) {
                truck.advance(0.05);
                for (const corner of corners) near = Math.min(near, Math.hypot(...silo.toLocal(...trailer.toWorld(...corner))));
            }
            const [x, z] = silo.toLocal(...trailer.toWorld(0, -trailer.length / 2));
            expect(near).toBeGreaterThan(3.4);
            expect(Math.abs(x)).toBeLessThan(0.1);
            expect(z).toBeCloseTo(silo.grateZ + 0.7, 1);
        }
    }
});
