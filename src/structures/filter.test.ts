import { expect, test } from "bun:test";
import { CombineHarvester, DraperHeader, GrainHeader, Header, LargeCombine, MediumCombine, RowCropTractor, TrackedTractor, GrainTrailer, GrainTruck, Implement, REVERSE_SPEED, SmallSeedDrill, SHOP, UtilityTractor } from "../vehicles";
import { accepts, breadth, CATEGORIES, FILTER_TREE, filterText, fitsIn, modelsFor, nodeState, withNode } from "./filter";
import { HeaderSpace, LargeCarport, LargeSpace, PARKING_SPACES, SmallCarport, SmallSpace } from "./parking";

const [vehicles, implements_] = FILTER_TREE as [(typeof FILTER_TREE)[number], (typeof FILTER_TREE)[number]];
const child = (label: string) => [...vehicles.children, ...implements_.children].find((node) => node.label === label)!;

test("small spaces take tractors and implements; large ones take everything but headers", () => {
    for (const Type of [LargeSpace, LargeCarport]) for (const Model of SHOP) expect(fitsIn(new Type(), new Model())).toBe(!(new Model() instanceof Header));
    for (const Type of [SmallSpace, SmallCarport]) {
        for (const Model of [UtilityTractor, RowCropTractor, GrainTrailer, SmallSeedDrill]) expect(fitsIn(new Type(), new Model())).toBe(true);
        for (const Model of [CombineHarvester, MediumCombine, LargeCombine, GrainTruck, GrainHeader, DraperHeader]) expect(fitsIn(new Type(), new Model())).toBe(false);
    }
});

test("the largest tractor fits a small space in the open but not under its roof", () => {
    expect(fitsIn(new SmallSpace(), new TrackedTractor())).toBe(true);
    expect(fitsIn(new SmallCarport(), new TrackedTractor())).toBe(false);
});

test("a header space takes headers, and nothing else until it is told to", () => {
    const space = new HeaderSpace();
    expect(filterText(space.filters[0]!)).toBe("Headers");
    for (const Model of SHOP) {
        const vehicle = new Model();
        expect(fitsIn(space, vehicle) && accepts(space.filters[0]!, vehicle.model)).toBe(vehicle instanceof Header);
    }
});

test("every machine for sale is in one category of the shop", () => {
    expect(CATEGORIES.flatMap((c) => c.models).sort()).toEqual(SHOP.map((Model) => new Model().model as string).sort());
    for (const { category, Models, models } of CATEGORIES) expect(Models.map((Model) => [new Model().category, new Model().model])).toEqual(models.map((model) => [category, model]));
});

test("a filter is narrowed and widened by group, by category and back to anything", () => {
    const only = withNode(null, implements_, false);
    expect(filterText(only)).toBe("Vehicles");
    expect(accepts(only, new UtilityTractor().model)).toBe(true);
    expect(accepts(only, new SmallSeedDrill().model)).toBe(false);
    const mixed = withNode(withNode(new Set(), child("Tractors"), true), child("Seeders"), true);
    expect(filterText(mixed)).toBe("Tractors, Seeders");
    expect(nodeState(mixed, vehicles)).toBe("some");
    expect(nodeState(mixed, implements_)).toBe("some");
    expect(nodeState(mixed, child("Combines"))).toBe("none");
    expect(withNode(withNode(mixed, vehicles, true), implements_, true)).toBeNull();
    expect(filterText(null)).toBe("Anything");
    expect(filterText(new Set())).toBe("Nothing");
});

test("a bay's breadth counts only what fits in it", () => {
    const space = new SmallSpace();
    expect(breadth(space, 0)).toBe(modelsFor(space).length);
    space.filters[0] = withNode(new Set(), child("Tractors"), true);
    expect(breadth(space, 0)).toBe(3);
});

test("everything that fits a space drives out of it and backs in again, into the middle and between its sides", () => {
    for (const Type of PARKING_SPACES)
        for (const Model of SHOP) {
            const space = new Type();
            space.position = [20, 10];
            space.heading = 0.9;
            const vehicle = new Model();
            // Implements are pushed in by a tractor: see haul.test.ts.
            if (vehicle instanceof Implement || !fitsIn(space, vehicle)) continue;
            const { at, heading } = space.bayPose(0);
            const [ax, az] = space.apron(0, vehicle.length);
            vehicle.place(at, heading);
            vehicle.drive([...space.leaveBay(0, vehicle.length), { x: ax + 45, z: az + 20 }, { x: ax + 10, z: az + 30 }, ...space.enterBay(0, vehicle.length)]);
            let side = 0;
            for (let i = 0; i < 6000 && vehicle.moving; i++) {
                const reversing = vehicle.path[vehicle.target]?.reverse;
                vehicle.advance(0.05);
                if (reversing) expect(vehicle.speed).toBeLessThanOrEqual(REVERSE_SPEED + 1e-9);
                for (const z of [-0.5, 0, 0.5]) {
                    const [x, along] = space.toLocal(...vehicle.toWorld(0, z * vehicle.length));
                    if (Math.abs(along) < space.depth / 2) side = Math.max(side, Math.abs(x) + vehicle.width / 2);
                }
            }
            expect(vehicle.moving).toBe(false);
            expect(side).toBeLessThan(space.width / 2);
            expect(Math.hypot(vehicle.position[0] - at[0], vehicle.position[1] - at[1])).toBeLessThan(1e-6);
            expect(Math.cos(vehicle.heading - heading)).toBeCloseTo(1, 4);
        }
});
