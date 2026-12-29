import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { createField, deleteField, type Field, setCrop } from "../src/fields";
import { countCells } from "../src/fields/cover";
import { FieldWorks } from "../src/fields/crew";
import { nearestEdgePoint } from "../src/fields/field-work";
import { type Point2, pointInPolygon } from "../src/fields/geometry";
import { Harvest, harvestProblem, harvestStatus, startHarvest } from "../src/fields/harvest";
import { tripOf } from "../src/fields/header-trip";
import { Haul } from "../src/haul";
import { addRoad, Roads } from "../src/roads";
import { addStructure, buyVehicle, orderProblem, type Parking, placementProblem, setFilter, Silo, type StructureKind, Structures } from "../src/structures";
import { CUT, Ground, Terrain } from "../src/terrain";
import { DraperHeader, GrainHeader, GrainTruck, type Harvester, Header, LargeCombine, MediumCombine, RowCropTractor, TrackedTractor, type Vehicle } from "../src/vehicles";
import { angleDelta } from "../src/vehicles/rig";
import { type Farm, openFarm } from "./farm";

// Combines that tow their header to the field on a wagon, take it on there, harvest, and bring it back.
// Run by path: `bun test ./tests/headers.test.ts`. With SHALLOT_CAPTURE_DIR set it draws the game too, and writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
let sim: Farm;
let origin: Point2;
let fields: Field[];
let parking: Parking;
let space: Parking;
let medium: Harvester;
let large: Harvester;
let grain: Header;
let draper: Header;

beforeAll(async () => {
    sim = await openFarm({ sandbox: true, month: 5 });
});
afterAll(() => sim?.dispose());

/** Let game time pass, a second of it a frame, until something is so; `each` looks at every frame. */
const until = (done: () => boolean, each = () => {}, limit = 3000) => sim.until(done, { each, limit });

/** Whether a machine is back in its place, a header on its wagon. */
const stands = (vehicle: Vehicle, bay: number, at = parking) => {
    const pose = at.bayPose(bay, vehicle);
    const body = vehicle instanceof Header ? vehicle.wagon : vehicle;
    expect(vehicle.task).toBeNull();
    expect(at.bays[bay]).toBe(vehicle);
    expect(Math.hypot(body.position[0] - pose.at[0], body.position[1] - pose.at[1])).toBeLessThan(0.01);
    expect(Math.abs(angleDelta(body.heading, pose.heading))).toBeLessThan(0.01);
};
/** Both pairs home, with nothing on. */
const allHome = () => {
    expect([medium.implement, large.implement]).toEqual([null, null]);
    for (const [bay, vehicle] of [medium, grain, large, draper].entries()) stands(vehicle, bay);
};
const phase = (combine: Harvester) => tripOf(sim.world, combine)?.phase ?? null;
/** Keep a combine out of it, or let it back in. */
const busy = (combine: Harvester, is: boolean) => Object.assign(combine, { task: is ? "Being washed" : null, engaged: is });
/** A header is only on the front of a combine beside its field, and never on a road. */
const watchRoads = (combine: Harvester, field: Field) => () => {
    if (!combine.header) return;
    const [x, z] = combine.position;
    expect(sim.world.resource(Roads).graph.surfaceDistance(x, z)).toBeGreaterThan(0);
    const edge = nearestEdgePoint(field.points, [x, z]);
    if (!pointInPolygon(x, z, field.points)) expect(Math.hypot(edge[0] - x, edge[1] - z)).toBeLessThan(45);
};
/** Ripe wheat on a field again. */
const replant = (field: Field) => {
    setCrop(sim.world, field.id, null);
    setCrop(sim.world, field.id, "wheat");
    // The harvest before it is over with.
    sim.world.step(1 / 60);
};
const status = (field: Field) => harvestStatus(sim.world, field.id).state;

test("the larger combines and headers go in a combine parking; without its own header a combine can't harvest", async () => {
    const { world } = sim;
    const row: [StructureKind, number][] = [["combine-parking", 0], ["combine-barn", 20], ["parking-large", -20], ["silo", 75]];
    const lots: [number, number][] = [[-80, 95], [20, 95]];
    // A flat spot for the row, with two fields across the yard from it.
    search: for (let r = 0; r < 400; r += 20)
        for (let a = 0; a < 12; a++) {
            origin = [Math.sin(a * 0.52) * r, Math.cos(a * 0.52) * r];
            const clear = (kind: StructureKind, x: number, z: number) => {
                const probe = addStructure(world, kind, [origin[0] + x, origin[1] + z], 0);
                const problem = placementProblem(world, probe);
                const state = world.resource(Structures);
                state.list = state.list.filter((s) => s !== probe);
                return !problem;
            };
            const ground = lots.every(([x, z]) => [0, 20, 40, 60].every((dx) => [0, 20, 40, 60].every((dz) => clear("parking-small", x + dx, z + dz))));
            if (ground && row.every(([kind, x]) => clear(kind, x, 0))) break search;
        }
    parking = addStructure(world, "combine-parking", origin, 0) as Parking;
    space = addStructure(world, "parking-large", [origin[0] - 20, origin[1]], 0) as Parking;
    const silo = addStructure(world, "silo", [origin[0] + 75, origin[1]], 0) as Silo;
    expect(silo.grain).toBe(0);
    // A road past the yard and along the fields.
    addRoad(world, "dirt-road", [[origin[0] - 110, origin[1] + 72], [origin[0] + 110, origin[1] + 72]], new Set());
    fields = lots.map(([x, z]) => {
        const at = (dx: number, dz: number): Point2 => [origin[0] + x + dx, origin[1] + z + dz];
        const field = createField(world, [at(0, 0), at(70, 0), at(70, 65), at(0, 65)])!;
        setCrop(world, field.id, "wheat");
        return field;
    });
    expect(orderProblem(world, MediumCombine, { parking: space, bay: 0 })).toBe("It needs a combine parking or a combine barn: build one first");
    expect(orderProblem(world, GrainHeader, { parking: space, bay: 0 })).toBe("It needs a combine parking or a combine barn: build one first");
    medium = buyVehicle(world, parking, MediumCombine) as Harvester;
    expect(harvestProblem(world, fields[0]!.id)).toBe("Buy a header for the combine's bay in the shop");
    // The draper is too wide for it, so that goes in the other bay.
    expect(orderProblem(world, DraperHeader, { parking, bay: 1 })).toBe("It is too wide for the combine in that bay");
    expect(orderProblem(world, RowCropTractor, { parking, bay: 0 })).toBe("That place is for a combine");
    draper = buyVehicle(world, parking, DraperHeader) as Header;
    expect(draper.home!.bay).toBe(3);
    // It is of no use to the medium one there.
    expect(harvestProblem(world, fields[0]!.id)).toBe("Buy a header for the combine's bay in the shop");
    expect(orderProblem(world, MediumCombine, { parking, bay: 2 })).toBe("It can't take the header in that bay");
    grain = buyVehicle(world, parking, GrainHeader) as Header;
    expect(harvestProblem(world, fields[0]!.id)).toBeNull();
    large = buyVehicle(world, parking, LargeCombine) as Harvester;
    allHome();
    world.step(1 / 60);
    await sim.picture("headers-parked", [origin[0], origin[1] + 2], 48, 0.7);
});

test("a combine tows its header to the field, takes it on there, harvests it all, and tows it back", async () => {
    const { world } = sim;
    const field = fields[0]!;
    busy(large, true);
    expect(startHarvest(world, field.id)).toBe(true);
    expect(status(field)).toBe("travelling");
    expect(medium.implement).toBe(grain.wagon);
    expect(grain.task).not.toBeNull();
    const seen: string[] = [];
    const roads = watchRoads(medium, field);
    const note = () => {
        roads();
        const now = `${phase(medium)}, ${status(field)}`;
        if (seen.at(-1) !== now) seen.push(now);
    };
    until(() => medium.travelled > 105, note);
    await sim.picture("header-towed", medium.position, 34, 2.4);
    until(() => phase(medium) === "taking", note);
    const left: Point2 = [...grain.wagon.position];
    expect(pointInPolygon(...left, field.points)).toBe(false);
    until(() => phase(medium) === "taking" && medium.target >= medium.path.length - 1, note);
    await sim.picture("header-taking", grain.wagon.position, 34, 1.2);
    until(() => medium.header === grain && medium.working && medium.lift === 0 && medium.grain > 500, note);
    await sim.picture("header-cutting", medium.position, 30, 0.8);
    // The wagon waits where it was left.
    expect(grain.wagon.position).toEqual(left);
    until(() => phase(medium) === "home", note);
    await sim.picture("header-hitched", medium.position, 34, 0.8);
    until(() => medium.path[medium.target]?.reverse === true, note);
    until(() => medium.target >= medium.path.length - 1, note);
    await sim.picture("header-backing", [origin[0], origin[1] + 14], 60, 0.7);
    until(() => status(field) === "done", note);
    expect(seen).toEqual(["towing, travelling", "taking, fetching", "fitting, fetching", "cutting, travelling", "cutting, harvesting", "cutting, waiting", "cutting, returning", "laying, returning", "hitching, returning", "home, returning", "null, done"]);
    busy(large, false);
    allHome();
    // Nothing of the crop is left standing.
    const { set, total } = countCells(world.resource(Ground).cover, field, CUT);
    expect(set).toBe(total);
    expect(medium.grain).toBeGreaterThan(1500);
});

test("the large combine takes the widest header, and a truck pulls up beside it clear of that", async () => {
    const { world } = sim;
    const truck = buyVehicle(world, space, GrainTruck)!;
    medium.grain = 0;
    large.grain = large.grainTankCapacity * 0.75;
    const field = fields[1]!;
    busy(medium, true);
    expect(startHarvest(world, field.id)).toBe(true);
    let closest = Infinity;
    const roads = watchRoads(large, field);
    const watch = () => {
        roads();
        if (!large.header) return;
        // The truck's sides against the ends of the header.
        for (const z of [-0.5, 0, 0.5])
            for (const x of [-0.5, 0.5]) {
                const [px, pz] = truck.toWorld(x * truck.width, z * truck.length);
                const [dx, dz] = [px - draper.position[0], pz - draper.position[1]];
                const [sin, cos] = [Math.sin(draper.heading), Math.cos(draper.heading)];
                const [side, along] = [Math.abs(dx * cos - dz * sin) - draper.width / 2, Math.abs(dx * sin + dz * cos) - draper.length / 2];
                closest = Math.min(closest, Math.hypot(Math.max(0, side), Math.max(0, along)));
            }
    };
    const load = (truck as GrainTruck).bed;
    until(() => load.load > 3000, watch);
    expect(large.header).toBe(draper);
    await sim.picture("header-unloading", large.position, 36, 0.6);
    until(() => status(field) === "done" && !world.resource(Haul).jobs.length, watch);
    expect(closest).toBeGreaterThan(0.5);
    // It was emptied before it laid the header down.
    expect(large.grain).toBeLessThan(100);
    busy(medium, false);
    allHome();
});

test("called off at any point, a combine still brings its header home on the wagon", () => {
    const { world } = sim;
    busy(large, true);
    const { points } = fields[0]!;
    let field = fields[0]!;
    for (const at of ["towing", "taking", "fitting", "cutting", "laying", "hitching", "home"]) {
        if (at !== "towing") field = createField(world, points)!;
        replant(field);
        expect(startHarvest(world, field.id)).toBe(true);
        expect(world.resource(Harvest).jobs.find((j) => j.field === field.id)!.vehicle).toBe(medium);
        let frames = 0;
        until(() => phase(medium) === at && ++frames > 1);
        if (at === "cutting") until(() => status(field) === "harvesting");
        deleteField(world, field.id);
        world.step(1 / 60);
        expect(world.resource(Harvest).homebound).toEqual([medium]);
        until(() => medium.task === null, watchRoads(medium, field));
        expect(world.resource(Harvest).homebound).toEqual([]);
        expect(phase(medium)).toBeNull();
        expect(medium.implement).toBeNull();
        stands(medium, 0);
        stands(grain, 1);
    }
    fields[0] = createField(world, points)!;
    busy(large, false);
});

test("on its way back with the wagon a combine goes straight on to another field with it", () => {
    const { world } = sim;
    busy(large, true);
    const [a, b] = fields as [Field, Field];
    for (const field of fields) replant(field);
    expect(startHarvest(world, a.id)).toBe(true);
    until(() => status(a) === "harvesting");
    expect(harvestProblem(world, b.id)).toBe("All combines are busy");
    // Until the wagon is hitched on it can't be sent anywhere.
    until(() => phase(medium) === "hitching");
    expect(status(a)).toBe("returning");
    expect(harvestProblem(world, b.id)).toBe("All combines are busy");
    until(() => phase(medium) === "home");
    expect(startHarvest(world, b.id)).toBe(true);
    expect(status(a)).toBe("done");
    expect(status(b)).toBe("travelling");
    let parked = false;
    until(() => status(b) === "returning", () => (parked ||= medium.task === null));
    expect(parked).toBe(false);

    // Called off, it can be sent out again as well once it tows the header home.
    until(() => status(b) === "done");
    replant(a);
    expect(startHarvest(world, a.id)).toBe(true);
    until(() => status(a) === "harvesting");
    setCrop(world, a.id, null);
    world.step(1 / 60);
    expect(world.resource(Harvest).homebound).toEqual([medium]);
    replant(b);
    until(() => phase(medium) === "home");
    expect(startHarvest(world, b.id)).toBe(true);
    expect(world.resource(Harvest).homebound).toEqual([]);
    until(() => status(b) === "done");
    busy(large, false);
    allHome();
});

test("two of them share a field, their wagons apart", async () => {
    const { world } = sim;
    const [field] = fields as [Field];
    replant(field);
    const harvesting = world.resource(FieldWorks).find((work) => work.machine === "combine")!;
    expect(startHarvest(world, field.id)).toBe(true);
    expect(harvesting.sendHelp(world, field.id)).toBe(true);
    until(() => medium.header !== null && large.header !== null);
    const [p, q] = [grain.wagon.position, draper.wagon.position];
    expect(Math.hypot(p[0] - q[0], p[1] - q[1])).toBeGreaterThan(25);
    until(() => status(field) === "done");
    const { set, total } = countCells(world.resource(Ground).cover, field, CUT);
    expect(set).toBe(total);
    allHome();
});

test("a combine whose bay is given to something else takes its header along to another", async () => {
    const { world } = sim;
    const barn = addStructure(world, "combine-barn", [origin[0] + 20, origin[1]], 0) as Parking;
    setFilter(world, { parking, bay: 0 }, new Set());
    until(() => barn.bays[0] === medium && !medium.task && !grain.task);
    stands(medium, 0, barn);
    stands(grain, 1, barn);
    expect(parking.bays).toEqual([null, null, large, draper]);
    await sim.picture("combine-barn", [origin[0] + 10, origin[1] + 2], 60, 0.7);
});

test("on a new map a combine that is out is put back in its bay, its header behind it", () => {
    const { world } = sim;
    const [a, b] = fields as [Field, Field];
    for (const field of [a, b]) replant(field);
    // One on the way back from a field that is gone, one at work.
    expect(startHarvest(world, a.id)).toBe(true);
    const first = world.resource(Harvest).jobs.find((j) => j.field === a.id)!.vehicle;
    until(() => status(a) === "harvesting");
    deleteField(world, a.id);
    expect(startHarvest(world, b.id)).toBe(true);
    const second = world.resource(Harvest).jobs.find((j) => j.field === b.id)!.vehicle;
    expect(second).not.toBe(first);
    until(() => phase(second) === "taking");
    expect(phase(first)).not.toBeNull();
    world.resource(Terrain).version++;
    world.step(1 / 60);
    for (const combine of [medium, large]) {
        expect([phase(combine), combine.implement, combine.task]).toEqual([null, null, null]);
        const [kept, header] = [combine.home!, combine === medium ? grain : draper];
        const at = world.resource(Structures).list.find((s) => s.id === kept.parking) as Parking;
        stands(combine, kept.bay, at);
        stands(header, kept.bay + 1, at);
    }
    expect(world.resource(Harvest).homebound).toEqual([]);
});

test("the larger tractors stand on their wheels and tracks beside each other", async () => {
    const { world } = sim;
    const [a, b] = [-40, -48].map((x) => addStructure(world, "parking-small", [origin[0] + x, origin[1] + 2], 0) as Parking);
    const machines = [buyVehicle(world, a!, RowCropTractor)!, buyVehicle(world, b!, TrackedTractor)!];
    world.step(1 / 60);
    // Mid-turn, for the picture: the front half swings to the left.
    machines[1]!.steer = 0.45;
    await sim.picture("tractors", [origin[0] - 44, origin[1] + 2], 22, 0.7);
});
