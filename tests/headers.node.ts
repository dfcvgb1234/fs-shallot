import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock } from "../src/economy/clock";
import { createField, deleteField, type Field, setCrop } from "../src/fields";
import type { Point2 } from "../src/fields/geometry";
import { Harvest, harvestProblem, harvestStatus, startHarvest } from "../src/fields/harvest";
import { GamePlugin } from "../src/game";
import { Haul } from "../src/haul";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import { addStructure, buyVehicle, orderProblem, type Parking, placementProblem, setFilter, Silo, type StructureKind, Structures } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { DraperHeader, GrainHeader, GrainTruck, type Harvester, type Header, LargeCombine, MediumCombine, RowCropTractor, TrackedTractor, type Vehicle, Vehicles } from "../src/vehicles";
import { angleDelta } from "../src/vehicles/rig";
import { startInSummer } from "./dates";
import { poseVehicle, vehicleView } from "../src/view/vehicles";

// Combines that fetch a header from its space, harvest with it, and bring it back, in the full game.
// Run by path: `bun test ./tests/headers.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let origin: Point2;
let fields: Field[];
const bays = {} as Record<"medium" | "large" | "truck" | "grain" | "draper", Parking>;
let medium: Harvester;
let large: Harvester;
let grain: Header;
let draper: Header;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    world.resource(Intake).sandbox = true;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    startInSummer(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Draw the game from close by. Drawing is slow without a GPU, so it is done for the pictures alone. */
async function frame(name: string, [x, z]: Point2, distance: number, yaw: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const camera = app.world.resource(RtsCamera);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    attachTexture(app.world, camera.camera, { width: WIDTH, height: HEIGHT });
    app.world.resource(Clock).paused = true;
    for (let i = 0; i < 3; i++) app.world.step(0.05);
    app.world.resource(Clock).paused = false;
    const image = await captureTexture(app.world, camera.camera);
    detachView(app.world, camera.camera);
    const rgb = new Uint8Array(image.width * image.height * 3);
    for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
    await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
}

/** Let game time pass, a second of it a frame, until something is so; `each` looks at every frame. */
function until(done: () => boolean, each = () => {}, limit = 3000): void {
    const clock = app.world.resource(Clock);
    for (let seconds = 0; !done(); seconds++) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        clock.skip = 1;
        app.world.step(1 / 60);
        each();
    }
}

const stands = (vehicle: Vehicle, parking: Parking, turned = 0) => {
    const { at, heading } = parking.bayPose(0);
    expect(vehicle.task).toBeNull();
    expect(Math.hypot(vehicle.position[0] - at[0], vehicle.position[1] - at[1])).toBeLessThan(0.01);
    expect(Math.abs(angleDelta(vehicle.heading, heading + turned))).toBeLessThan(0.01);
};
/** Ripe wheat on a field again. */
const replant = (field: Field) => {
    setCrop(app.world, field.id, null);
    setCrop(app.world, field.id, "wheat");
    // The harvest before it is over with.
    app.world.step(1 / 60);
};
const status = (field: Field) => harvestStatus(app.world, field.id).state;

test("headers have spaces of their own; without one a combine can't harvest", async () => {
    const { world } = app;
    const row: [keyof typeof bays, StructureKind, number][] = [
        ["medium", "parking-large", -22],
        ["large", "parking-large", -14.5],
        ["truck", "parking-large", -7],
        ["grain", "parking-header", 4],
        ["draper", "parking-header", 18],
    ];
    const lots: [number, number][] = [[-75, 45], [15, 45]];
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
            if (ground && row.every(([, kind, x]) => clear(kind, x, 0)) && clear("silo", 60, 0)) break search;
        }
    for (const [name, kind, x] of row) bays[name] = addStructure(world, kind, [origin[0] + x, origin[1]], 0) as Parking;
    const silo = addStructure(world, "silo", [origin[0] + 60, origin[1]], 0) as Silo;
    expect(silo.grain).toBe(0);
    fields = lots.map(([x, z]) => {
        const at = (dx: number, dz: number): Point2 => [origin[0] + x + dx, origin[1] + z + dz];
        const field = createField(world, [at(0, 0), at(70, 0), at(70, 65), at(0, 65)])!;
        setCrop(world, field.id, "wheat");
        return field;
    });
    medium = buyVehicle(world, bays.medium, MediumCombine) as Harvester;
    expect(harvestProblem(world, fields[0]!.id)).toBe("Buy a header for the combine in the shop");
    // The draper is too wide for it, and no header goes in an ordinary space.
    draper = buyVehicle(world, bays.draper, DraperHeader) as Header;
    expect(harvestProblem(world, fields[0]!.id)).toBe("The header is too wide for the combine: buy a narrower one");
    expect(orderProblem(world, GrainHeader, { parking: bays.large, bay: 0 })).toBe("It is too big for that space");
    expect(orderProblem(world, RowCropTractor, { parking: bays.grain, bay: 0 })).toBe("That space is set to other machines");
    grain = buyVehicle(world, bays.grain, GrainHeader) as Header;
    expect(harvestProblem(world, fields[0]!.id)).toBeNull();
    large = buyVehicle(world, bays.large, LargeCombine) as Harvester;
    stands(grain, bays.grain, Math.PI);
    stands(large, bays.large);
    world.step(1 / 60);
    await frame("headers-parked", [origin[0], origin[1] + 4], 44, 0.5);
});

test("a combine picks its header up, harvests the whole field with it, and brings it back", async () => {
    const { world } = app;
    const field = fields[0]!;
    // The medium one stands nearer the first field, and the large one nearer the second.
    expect(startHarvest(world, field.id)).toBe(true);
    expect(status(field)).toBe("fetching");
    expect(grain.task).not.toBeNull();
    const seen = new Set<string>();
    const note = () => seen.add(status(field));
    until(() => medium.implement !== null, note);
    expect(medium.implement).toBe(grain);
    await frame("header-on", medium.position, 30, 2.4);
    until(() => status(field) === "travelling" && medium.lift === 1 && !medium.path[medium.target]?.reverse, note);
    await frame("header-raised", medium.position, 26, 1.2);
    until(() => status(field) === "harvesting" && medium.lift === 0 && medium.grain > 500, note);
    await frame("header-cutting", medium.position, 30, 0.8);
    until(() => status(field) === "done", note);
    expect(seen).toContain("returning");
    expect(medium.implement).toBeNull();
    stands(medium, bays.medium);
    stands(grain, bays.grain, Math.PI);
    // Nothing of the crop is left standing.
    expect(world.resource(Harvest).jobs.find((j) => j.field === field.id)!.worked).toBeGreaterThan(300);
    expect(medium.grain).toBeGreaterThan(1500);
    await frame("harvested", [origin[0] - 20, origin[1] + 50], 120, 0.3);
});

test("the large combine takes the widest header, and a truck pulls up beside it clear of that", async () => {
    const { world } = app;
    const truck = buyVehicle(world, bays.truck, GrainTruck)!;
    medium.grain = 0;
    large.grain = large.grainTankCapacity * 0.75;
    const field = fields[1]!;
    // The nearest combine to this field: keep the medium one at home.
    medium.task = "Being washed";
    medium.engaged = true;
    expect(startHarvest(world, field.id)).toBe(true);
    let closest = Infinity;
    const watch = () => {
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
    await frame("header-unloading", large.position, 36, 0.6);
    until(() => status(field) === "done" && !world.resource(Haul).jobs.length, watch);
    expect(closest).toBeGreaterThan(0.5);
    stands(large, bays.large);
    stands(draper, bays.draper, Math.PI);
    expect(large.grain).toBeLessThan(100);
    medium.engaged = false;
    until(() => medium.task === null);
});

test("called off on the field, the combine still brings the header back; before it has it, it just goes home", () => {
    const { world } = app;
    const field = fields[0]!;
    replant(field);
    expect(startHarvest(world, field.id)).toBe(true);
    const job = world.resource(Harvest).jobs.find((j) => j.field === field.id)!;
    const { vehicle, header } = job;
    until(() => status(field) === "harvesting");
    deleteField(world, field.id);
    until(() => vehicle.task === null && header!.task === null);
    expect(vehicle.implement).toBeNull();
    expect(world.resource(Harvest).homebound.length).toBe(0);
    stands(vehicle, vehicle === medium ? bays.medium : bays.large);
    stands(header!, header === grain ? bays.grain : bays.draper, Math.PI);

    const other = fields[1]!;
    replant(other);
    expect(startHarvest(world, other.id)).toBe(true);
    const next = world.resource(Harvest).jobs.find((j) => j.field === other.id)!;
    for (let i = 0; i < 3; i++) {
        world.resource(Clock).skip = 1;
        world.step(1 / 60);
    }
    expect(status(other)).toBe("fetching");
    deleteField(world, other.id);
    until(() => next.vehicle.task === null);
    expect(next.vehicle.implement).toBeNull();
    expect(next.header!.task).toBeNull();
});

test("on its way back with the header a combine goes straight on to another field with it", () => {
    const { world } = app;
    // The last test took the fields away. Its neighbour keeps out of this one.
    large.task = "Being washed";
    large.engaged = true;
    fields = [[-75, 45], [15, 45]].map(([x, z]) => {
        const at = (dx: number, dz: number): Point2 => [origin[0] + x! + dx, origin[1] + z! + dz];
        return createField(world, [at(0, 0), at(70, 0), at(70, 65), at(0, 65)])!;
    });
    const [a, b] = fields as [Field, Field];
    for (const field of fields) replant(field);
    expect(startHarvest(world, a.id)).toBe(true);
    until(() => status(a) === "harvesting");
    expect(harvestProblem(world, b.id)).toBe("All combines are busy");
    until(() => status(a) === "returning");
    expect(medium.header).toBe(grain);
    expect(startHarvest(world, b.id)).toBe(true);
    expect(status(a)).toBe("done");
    expect(status(b)).toBe("travelling");
    let off = false;
    until(() => status(b) === "returning", () => (off ||= medium.header === null));
    expect(off).toBe(false);

    // Called off with the header on, it can be sent out again as well.
    replant(a);
    expect(startHarvest(world, a.id)).toBe(true);
    until(() => status(a) === "harvesting");
    setCrop(world, a.id, null);
    world.step(1 / 60);
    expect(world.resource(Harvest).homebound).toEqual([medium]);
    replant(b);
    expect(startHarvest(world, b.id)).toBe(true);
    expect(world.resource(Harvest).homebound).toEqual([]);
    until(() => status(b) === "done");
    stands(medium, bays.medium);
    stands(grain, bays.grain, Math.PI);
    large.engaged = false;
    until(() => large.task === null);
});

test("a header whose space is given to something else is taken to another", () => {
    const { world } = app;
    const spare = addStructure(world, "parking-header", [origin[0] + 32, origin[1]], 0) as Parking;
    setFilter(world, { parking: bays.grain, bay: 0 }, new Set());
    until(() => spare.bays[0] === grain && !grain.task && [medium, large].every((v) => !v.task));
    stands(grain, spare, Math.PI);
    expect(bays.grain.bays[0]).toBeNull();
});

test("the larger tractors stand on their wheels and tracks beside each other", async () => {
    const { world } = app;
    const [a, b] = [-34, -42].map((x) => addStructure(world, "parking-small", [origin[0] + x, origin[1] + 2], 0) as Parking);
    const machines = [buyVehicle(world, a!, RowCropTractor)!, buyVehicle(world, b!, TrackedTractor)!];
    world.step(1 / 60);
    for (const machine of machines) expect(vehicleView(world, machine).rig).not.toBeNull();
    // Mid-turn, for the picture: the front half swings to the left.
    machines[1]!.steer = 0.45;
    poseVehicle(world, machines[1]!);
    await frame("tractors", [origin[0] - 38, origin[1] + 2], 22, 0.7);
});
