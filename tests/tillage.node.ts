import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock } from "../src/economy/clock";
import { createField, deleteField, type Field, harvested, polygonArea, setCrop } from "../src/fields";
import { countCells } from "../src/fields/cover";
import type { Point2 } from "../src/fields/geometry";
import { Harvest, startHarvest, harvestStatus } from "../src/fields/harvest";
import { expectedYield, sowProblem, sowStatus, startSowing } from "../src/fields/sowing";
import { cancelTilling, startTilling, Tilling, tillProblem, tillStatus } from "../src/fields/tillage";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle } from "../src/structures";
import { CROP, CUT, DEFAULT_SETTINGS, FIELD_ID, Ground, PRESETS, regenerate } from "../src/terrain";
import { CombineHarvester, FourFurrowPlough, GrainTruck, LargeDiscHarrow, LargeSeedbedCultivator, removeVehicle, SmallSeedDrill, type Tillage, TrackedTractor, TwelveFurrowPlough, type Vehicle, Vehicles } from "../src/vehicles";
import { startInSummer } from "./dates";
import { placeBarnNear, placeSpaceNear } from "./structures-helpers";

// Working the soil with tractors, in the full game: stubble, seedbed, and sowing after them.
// Run by path: `bun test ./tests/tillage.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let fields: Field[];
let tractor: TrackedTractor;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    // The machines are bought at once, and money and months don't matter here.
    world.resource(Intake).sandbox = true;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    startInSummer(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    fields = [-1, 1].map((i) => createField(world, [[i * 32 - 28, -28], [i * 32 + 28, -28], [i * 32 + 28, 28], [i * 32 - 28, 28]]));
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Draw the game from close by, for the pictures alone. */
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

/** Let game time pass, a second of it a frame, until something is so. */
function until(done: () => boolean, limit = 2500): void {
    for (let seconds = 0; !done(); seconds++) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        app.world.resource(Clock).skip = 1;
        app.world.step(1 / 60);
    }
}

const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);
const find = <V extends Vehicle>(Model: new () => V) => app.world.resource(Vehicles).list.find((v): v is V => v instanceof Model)!;
const share = (field: Field, bit: number) => {
    const { set, total } = countCells(app.world.resource(Ground).cover, field, bit);
    return set / total;
};
/** Leave a field in stubble, as a combine does. */
const cutDown = (field: Field) => {
    setCrop(app.world, field.id, null);
    setCrop(app.world, field.id, "wheat");
    app.world.step(1 / 60);
    const { cover } = app.world.resource(Ground);
    for (const page of cover.pages.values()) {
        for (const [k, value] of page.data.entries()) if ((value & FIELD_ID) === field.id && value & CROP) page.data[k] = value | CUT;
        cover.touch(page);
    }
    harvested(app.world, field);
    // The combine that did it is long home.
    const vehicle = find(CombineHarvester);
    const done = { field: field.id, vehicle, header: null, cutter: { workWidth: 5, reach: 5 }, berth: null!, lanes: [], joined: false, stage: "parking", workFrom: 0, workTo: 0, total: 1, worked: 1, whole: 1 } as const;
    app.world.resource(Harvest).jobs.push({ ...done, lanes: [], done: true, cleared: true, crop: "wheat", contract: 0, sown: field.sown });
};

test("a harvest leaves stubble, which a plough turns under where it drives, starting while the combine goes home", async () => {
    const { world } = app;
    const [field] = fields as [Field, Field];
    const barn = placeBarnNear(world, [0, 0], 90);
    for (const Model of [CombineHarvester, GrainTruck, SmallSeedDrill]) buyVehicle(world, barn, Model);
    tractor = buyVehicle(world, placeSpaceNear(world, [0, 0]), TrackedTractor) as TrackedTractor;
    const plough = buyVehicle(world, placeSpaceNear(world, [0, 0]), FourFurrowPlough) as FourFurrowPlough;
    expect(tillProblem(world, field.id, "plough")).toBe("Its soil is worked already");
    setCrop(world, field.id, "wheat");
    world.step(1 / 60);
    expect(tillProblem(world, field.id, "plough")).toBe("Already growing wheat");
    startHarvest(world, field.id);
    until(() => harvestStatus(world, field.id).state === "returning" || harvestStatus(world, field.id).state === "done");
    expect(field.soil).toBe("stubble");
    expect(share(field, CUT)).toBeGreaterThan(0.995);
    // Only the sandbox may sow in it.
    world.resource(Intake).sandbox = false;
    expect(sowProblem(world, field.id, "rye")).toBe("Work the stubble into the soil first");
    expect(tillProblem(world, field.id, "disc-harrow")).toBe("Buy a disc harrow in the shop");
    expect(tillProblem(world, field.id, "seedbed")).toBe("Work the stubble into the soil first");
    world.resource(Intake).sandbox = true;

    expect(startTilling(world, field.id, "plough")).toBe(true);
    expect(tillStatus(world, field.id)).toMatchObject({ state: "fetching", category: "plough" });
    expect(sowProblem(world, field.id, "rye")).toBe("Its soil is being worked");
    until(() => tillStatus(world, field.id).state === "working");
    expect(share(field, CUT)).toBeGreaterThan(0.99);
    until(() => share(field, CUT) < 0.55);
    expect(share(field, CUT)).toBeGreaterThan(0.45);
    expect(share(field, CROP)).toBe(share(field, CUT));
    expect(field.soil).toBe("stubble");
    expect(tractor.speed).toBeLessThan(4.01);
    await frame("ploughing", plough.position, 34, tractor.heading + 2.4);
    until(() => field.soil === "worked");
    expect(field).toMatchObject({ workedBy: "plough", crop: null, previous: "wheat" });
    until(idle);
    expect(share(field, CUT)).toBe(0);
    for (const vehicle of world.resource(Vehicles).list) expect(vehicle.home && !vehicle.engaged).toBe(true);
});

test("a wide tool opens at the first lane, goes on to the next field, and is folded on every road", async () => {
    const { world } = app;
    for (const field of fields) cutDown(field);
    const disc = buyVehicle(world, placeSpaceNear(world, [0, 0]), LargeDiscHarrow) as LargeDiscHarrow;
    for (const { id } of fields) expect(startTilling(world, id, "disc-harrow")).toBe(true);
    expect(tillStatus(world, fields[1]!.id).state).toBe("waiting");
    let hitched = 0;
    let on = false;
    let pictured = false;
    const inside = ([x, z]: Point2) => Math.abs(x) < 85 && Math.abs(z) < 55;
    const swath: number[] = [];
    while (!(idle() && fields.every((f) => f.soil === "worked"))) {
        world.resource(Clock).skip = 1;
        world.step(1 / 60);
        if (disc.tractor && !on) hitched++;
        on = disc.tractor !== null;
        if (tractor.speed > 0 && tractor.working) expect(disc.open).toBe(1);
        if (!inside(tractor.position)) expect(disc.open).toBe(0);
        if (tractor.working) swath.push(share(fields[0]!, CUT));
        if (!pictured && tractor.working && swath.length > 12) {
            pictured = true;
            await frame("harrowing", disc.position, 40, tractor.heading + 2.4);
        }
        if (swath.length > 3000) throw new Error("it never ends");
    }
    expect(hitched).toBe(1);
    expect(fields.map((f) => f.workedBy)).toEqual(["disc-harrow", "disc-harrow"]);
    // What it drove over is all of it: nothing is left for the end to tidy.
    expect(Math.min(...swath)).toBeLessThan(0.005);
});

test("the longest plough, and a seedbed after it, leave nothing out, and the crop gains from both", async () => {
    const { world } = app;
    const [field] = fields as [Field, Field];
    cutDown(field);
    const plain = expectedYield(world, field.id, "barley");
    // Now the wider of two ploughs is taken.
    const long = buyVehicle(world, placeSpaceNear(world, [0, 0]), TwelveFurrowPlough) as TwelveFurrowPlough;
    const seedbed = buyVehicle(world, placeSpaceNear(world, [0, 0]), LargeSeedbedCultivator) as LargeSeedbedCultivator;
    const work = (category: "plough" | "seedbed", tool: Tillage, soil: Field["soil"]) => {
        expect(startTilling(world, field.id, category)).toBe(true);
        until(() => tool.tractor === tractor);
        let left = 1;
        until(() => {
            if (field.soil !== soil) left = category === "plough" ? share(field, CROP) : 1 - share(field, CUT);
            return field.soil === soil;
        });
        expect(left).toBeLessThan(0.005);
    };
    work("plough", long, "worked");
    expect(expectedYield(world, field.id, "barley") / plain).toBeCloseTo(1.1, 6);
    expect(startTilling(world, field.id, "seedbed")).toBe(true);
    until(() => share(field, CUT) > 0.4);
    await frame("seedbed", seedbed.position, 40, tractor.heading + 2.4);
    until(() => field.soil === "fine" && idle());
    expect(share(field, CUT)).toBe(1);
    expect(share(field, CROP)).toBe(0);
    expect(tillProblem(world, field.id, "seedbed")).toBe("It is a seedbed already");
    expect(expectedYield(world, field.id, "barley") / plain).toBeCloseTo(1.15, 6);

    // The drill's rows take the seedbed's place as it goes.
    expect(startSowing(world, field.id, "barley")).toBe(true);
    expect(field.growth!.yield / plain).toBeCloseTo(1.15, 6);
    until(() => sowStatus(world, field.id).state === "sowing" && share(field, CROP) > 0.4);
    expect(share(field, CUT) + share(field, CROP)).toBeCloseTo(1, 2);
    until(idle);
    expect(share(field, CUT)).toBeLessThan(0.005);
    expect(field).toMatchObject({ soil: "worked", workedBy: null });
});

test("an order can be taken back, and a field deleted under the tractor sends it home folded", () => {
    const { world } = app;
    const [a, b] = fields as [Field, Field];
    for (const field of fields) cutDown(field);
    startTilling(world, a.id, "disc-harrow");
    startTilling(world, b.id, "disc-harrow");
    cancelTilling(world, b.id);
    expect(tillStatus(world, b.id).state).toBe("none");
    expect(tillProblem(world, b.id, "disc-harrow")).toBeNull();
    until(() => tillStatus(world, a.id).state === "working" && share(a, CUT) < 0.8);
    deleteField(world, a.id);
    until(idle);
    const disc = find(LargeDiscHarrow);
    expect(disc.open === 0 && disc.home !== null).toBe(true);
    expect(world.resource(Tilling).jobs).toEqual([]);
    expect(b.soil).toBe("stubble");
});

test("new ground is meadow until the plough has been over it, and meadow again when the field is deleted halfway", async () => {
    const { world } = app;
    const [x, z] = [0, 75];
    const outline: Point2[] = [[x - 28, z - 24], [x + 20, z - 24], [x + 28, z + 24], [x - 28, z + 20]];
    const inside = polygonArea(outline);
    /** Cells of the ground that are the field's. */
    const turned = (field: Field) => countCells(world.resource(Ground).cover, field, 0).total;
    const field = createField(world, outline, { soil: "unbroken" });
    world.step(1 / 60);
    expect(turned(field)).toBe(0);
    world.resource(Intake).sandbox = false;
    expect(sowProblem(world, field.id, "rye")).toBe("Plough the new ground first");
    world.resource(Intake).sandbox = true;
    expect(tillProblem(world, field.id, "disc-harrow")).toBe("Plough the new ground first");
    expect(startTilling(world, field.id, "plough")).toBe(true);
    until(() => tillStatus(world, field.id).state === "working");
    expect(turned(field)).toBeLessThan(inside * 0.1);
    until(() => turned(field) > inside * 0.5);
    expect(field.soil).toBe("unbroken");
    // Another field drawn meanwhile leaves what is done as it is.
    const other = createField(world, [[x - 28, z + 40], [x, z + 40], [x, z + 60]], { soil: "unbroken" });
    world.step(1 / 60);
    expect(turned(field)).toBeLessThan(inside * 0.75);
    await frame("new-ground", find(TwelveFurrowPlough).position, 60, tractor.heading + 2.4);
    let before = 0;
    until(() => {
        if (field.soil === "unbroken") before = turned(field);
        return field.soil === "worked";
    });
    world.step(1 / 60);
    // It was all ploughed, not filled in at the end.
    expect(before / turned(field)).toBeGreaterThan(0.995);
    expect(turned(field) / inside).toBeCloseTo(1, 1);
    expect(field).toMatchObject({ workedBy: "plough", crop: null });
    expect(tillProblem(world, field.id, "seedbed")).toBeNull();
    expect(startSowing(world, field.id, "rye")).toBe(true);
    deleteField(world, field.id);

    expect(startTilling(world, other.id, "plough")).toBe(true);
    until(() => turned(other) > 50);
    deleteField(world, other.id);
    world.step(1 / 60);
    expect(turned(other)).toBe(0);
    until(idle);
    expect(turned(other)).toBe(0);
    expect(turned(field)).toBe(0);
});

test("a new map puts tractor and tool back, and the sandbox works the soil without either", () => {
    const { world } = app;
    const field = fields[1]!;
    startTilling(world, field.id, "disc-harrow");
    until(() => tillStatus(world, field.id).state === "working");
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    world.step(1 / 60);
    expect(world.resource(Tilling).jobs).toEqual([]);
    expect(idle()).toBe(true);
    expect(find(LargeDiscHarrow).open).toBe(0);

    cutDown(field);
    for (const tool of world.resource(Vehicles).list.filter((v) => v.category === "cultivator" || v.category === "seedbed")) removeVehicle(world, tool);
    expect(startTilling(world, field.id, "cultivator")).toBe(true);
    expect(field).toMatchObject({ soil: "worked", workedBy: "cultivator" });
    expect(startTilling(world, field.id, "seedbed")).toBe(true);
    world.step(1 / 60);
    expect(field).toMatchObject({ soil: "fine", workedBy: "cultivator" });
    expect(share(field, CUT)).toBe(1);
});
