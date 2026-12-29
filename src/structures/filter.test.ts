import { expect, test } from "bun:test";
import { CombineHarvester, DraperHeader, GrainHeader, Header, LargeCombine, MediumCombine, RowCropTractor, TrackedTractor, GrainTrailer, GrainTruck, Implement, REVERSE_SPEED, SmallSeedDrill, Harvester, type Vehicle, SHOP, UtilityTractor } from "../vehicles";
import { CombineBarn } from "./barn";
import { accepts, breadth, CATEGORIES, FILTER_TREE, filterText, fitsIn, modelsFor, nodeState, withNode } from "./filter";
import { CombineParking, LargeCarport, LargeSpace, PARKING_SPACES, SmallCarport, SmallSpace } from "./parking";

const [vehicles, implements_] = FILTER_TREE as [(typeof FILTER_TREE)[number], (typeof FILTER_TREE)[number]];
const child = (label: string) => [...vehicles.children, ...implements_.children].find((node) => node.label === label)!;

/** Headers, and what tows them. */
const paired = (vehicle: Vehicle) => vehicle instanceof Header || (vehicle instanceof Harvester && vehicle.detachable);

test("small spaces take tractors and implements; large ones take everything but headers and what tows them", () => {
    for (const Type of [LargeSpace, LargeCarport]) for (const Model of SHOP) expect(fitsIn(new Type(), new Model())).toBe(!paired(new Model()));
    for (const Type of [SmallSpace, SmallCarport]) {
        for (const Model of [UtilityTractor, RowCropTractor, GrainTrailer, SmallSeedDrill]) expect(fitsIn(new Type(), new Model())).toBe(true);
        for (const Model of [CombineHarvester, MediumCombine, LargeCombine, GrainTruck, GrainHeader, DraperHeader]) expect(fitsIn(new Type(), new Model())).toBe(false);
    }
});

test("the largest tractor fits a small space in the open but not under its roof", () => {
    expect(fitsIn(new SmallSpace(), new TrackedTractor())).toBe(true);
    expect(fitsIn(new SmallCarport(), new TrackedTractor())).toBe(false);
});

test("a combine parking has a place for each of two combines and one for its header behind it", () => {
    for (const space of [new CombineParking(), new CombineBarn()]) {
        expect([0, 1, 2, 3].map((bay) => space.bayName(bay))).toEqual(["Bay 1", "Bay 1, header", "Bay 2", "Bay 2, header"]);
        for (const Model of SHOP) {
            const vehicle = new Model();
            const taken = [0, 1, 2, 3].map((bay) => fitsIn(space, vehicle, bay) && accepts(space.filters[bay]!, vehicle.model));
            const [combine, header] = [vehicle instanceof Harvester && vehicle.detachable, vehicle instanceof Header];
            expect(taken).toEqual([combine, header, combine, header]);
        }
        // A small one may be let in.
        expect(fitsIn(space, new CombineHarvester(), 0)).toBe(true);
    }
});

test("a combine parking is as long as the longest combine with the widest header behind it, and no longer than it has to be", () => {
    const space = new CombineParking();
    const machines: Vehicle[] = SHOP.map((Model) => new Model());
    const combines = machines.filter((v): v is Harvester => v instanceof Harvester && v.detachable);
    const headers = machines.filter((v): v is Header => v instanceof Header);
    let longest = 0;
    for (const combine of combines)
        for (const header of headers) {
            const eye = space.standsAt(1, header) + header.wagon.drawbar[2];
            // The wagon's drawbar is on the pin as they stand.
            expect(eye).toBeCloseTo(space.standsAt(0, combine) + combine.pin[2], 6);
            const front = space.standsAt(0, combine) + combine.length / 2;
            const back = space.standsAt(1, header) - header.width / 2;
            expect(front).toBeLessThan(space.depth / 2);
            expect(back).toBeGreaterThan(-space.depth / 2);
            longest = Math.max(longest, front - back);
        }
    expect(longest).toBeGreaterThan(Math.max(...combines.map((c) => c.length)) + Math.max(...headers.map((h) => h.width)));
    expect(space.depth - longest).toBeLessThan(2);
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
            const { at, heading } = space.bayPose(0, vehicle);
            const [ax, az] = space.apron(0, vehicle.length);
            vehicle.place(at, heading);
            vehicle.drive([...space.leaveBay(0, vehicle.length), { x: ax + 45, z: az + 20 }, { x: ax + 10, z: az + 30 }, ...space.enterBay(0, vehicle.length, 0, space.standsAt(0, vehicle))]);
            let side = 0;
            for (let i = 0; i < 6000 && vehicle.moving; i++) {
                const reversing = vehicle.path[vehicle.target]?.reverse;
                vehicle.advance(0.05);
                if (reversing) expect(vehicle.speed).toBeLessThanOrEqual(REVERSE_SPEED + 1e-9);
                for (const z of [-0.5, 0, 0.5]) {
                    const [across, along] = space.toLocal(...vehicle.toWorld(0, z * vehicle.length));
                    const x = across - space.toLocal(...at)[0];
                    if (Math.abs(along) < space.depth / 2) side = Math.max(side, Math.abs(x) + vehicle.width / 2);
                }
            }
            expect(vehicle.moving).toBe(false);
            expect(side).toBeLessThan(space.bayWidth / 2);
            expect(Math.hypot(vehicle.position[0] - at[0], vehicle.position[1] - at[1])).toBeLessThan(1e-6);
            expect(Math.cos(vehicle.heading - heading)).toBeCloseTo(1, 4);
        }
});

test("a combine backs its header into its bay, between the bay's sides, and draws it out again", () => {
    for (const [combine, header] of [
        [new MediumCombine(), new GrainHeader()],
        [new LargeCombine(), new DraperHeader()],
    ] as const)
        for (const bay of [0, 2]) {
            const space = new CombineBarn();
            space.position = [30, -10];
            space.heading = 0.8;
            for (const [i, vehicle] of [[bay, combine], [bay + 1, header]] as const) {
                const { at, heading } = space.bayPose(i, vehicle);
                vehicle.place(at, heading);
            }
            const stood = [...header.position];
            // Hitched on where it stands, it doesn't jump.
            combine.couple(header.wagon);
            expect(Math.hypot(header.position[0] - stood[0]!, header.position[1] - stood[1]!)).toBeLessThan(1e-6);
            const { length, towed } = combine;
            const [ax, az] = space.apron(bay, length, towed);
            combine.drive([...space.leaveBay(bay, length, towed), { x: ax + 60, z: az + 20 }, { x: ax + 10, z: az + 40 }, ...space.enterBay(bay, length, towed, space.standsAt(bay, combine))]);
            const middle = space.toLocal(...space.bayPose(bay).at)[0];
            let side = 0;
            while (!combine.settled) {
                combine.advance(0.05);
                for (const x of [-0.5, 0.5])
                    for (const z of [-0.5, 0.5]) {
                        const [across, along] = space.toLocal(...header.toWorld(x * header.width, z * header.length));
                        if (Math.abs(along) < space.depth / 2) side = Math.max(side, Math.abs(across - middle));
                    }
            }
            expect(side).toBeLessThan(space.bayWidth / 2);
            expect(Math.hypot(header.position[0] - stood[0]!, header.position[1] - stood[1]!)).toBeLessThan(0.3);
        }
});
