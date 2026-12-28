import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock, MONTH, today } from "../src/economy/clock";
import { createField, type Field, plant, setCrop, sowing } from "../src/fields";
import { Automation } from "../src/fields/automation";
import type { Point2 } from "../src/fields/geometry";
import { harvestProblem } from "../src/fields/harvest";
import { assignRotation, Rotations, setCare } from "../src/fields/rotation";
import { startTreatment, Treating, treatStatus } from "../src/fields/treatment";
import { weedCover, weedLoss } from "../src/fields/weeds";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import { addStructure, buyVehicle, type Parking, placementProblem, type StructureKind, Structures } from "../src/structures";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import {
    type CareTool, CropCare, LargeSprayer, LargeSpreader, MediumSprayer, MediumSpreader, RowCropTractor, SmallSprayer, SmallSpreader, type Tractor, type Treatment,
    UtilityTractor, Vehicles,
} from "../src/vehicles";
import { setMonth } from "./dates";
import { vehicleView } from "../src/view/vehicles";

// Fertilizing and spraying with all six machines in the full game, by hand and by a rotation.
// Run by path: `bun test ./tests/treatment.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 60 : 3));
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let field: Field;
let tools: CareTool[];
let tractors: Tractor[];
let middle: Point2;

/** Draw the game from close by. Drawing is slow without a GPU, so it is done for the pictures alone. */
async function frame(name: string, [x, z]: Point2, distance: number, yaw: number, pitch?: number) {
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (!dir) return;
    const camera = app.world.resource(RtsCamera);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    if (pitch !== undefined) Object.assign(camera, { pitch, shownPitch: pitch });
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

/** Let game time pass, half a second of it a frame, until something is so; `each` looks at every frame. */
function until(done: () => boolean, each = () => {}, limit = 2000): void {
    for (let seconds = 0; !done(); seconds += 0.5) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        app.world.resource(Clock).skip = 0.5;
        app.world.step(1 / 60);
        each();
    }
}

const status = () => treatStatus(app.world, field.id).state;
const idle = () => app.world.resource(Vehicles).list.every((v) => !v.task);
/** Barley as it stands in the middle of April, sown a month before in soil full of weeds. */
function grow(month = 3.7, weeds = 0.8): void {
    setMonth(app.world, 2);
    // The date went back, so the rotations' next look at the fields would be long after.
    app.world.resource(Automation).next = 0;
    setCrop(app.world, field.id, null);
    plant(app.world, field.id, "barley", { ...sowing("barley", today(app.world), 1, weeds), drilled: false });
    app.world.resource(Clock).elapsed += (month - 2) * MONTH;
    app.world.step(1 / 60);
}
/** Leave only one machine, and the tractors, free to go. */
function only(tool: CareTool | null): void {
    for (const other of tools) Object.assign(other, { task: other === tool ? null : "Being washed", engaged: other !== tool });
}

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    world.resource(Intake).sandbox = true;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    setMonth(world, 3);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    // A flat spot for a row of eight spaces, and a field in front of it.
    const state = world.resource(Structures);
    let origin: Point2 | null = null;
    search: for (let r = 0; r < 500; r += 20)
        for (let a = 0; a < 12; a++) {
            const at: Point2 = [Math.sin(a * 0.52) * r, Math.cos(a * 0.52) * r];
            const clear = (kind: StructureKind, x: number, z: number) => {
                const probe = addStructure(world, kind, [at[0] + x, at[1] + z], 0);
                const problem = placementProblem(world, probe);
                state.list = state.list.filter((s) => s !== probe);
                return !problem;
            };
            if (![0, 1, 2, 3, 4, 5, 6, 7].every((i) => clear("parking-large", (i - 3.5) * 7.5, 0))) continue;
            if (![-60, -30, 0, 30, 60].every((x) => [50, 75, 100, 130].every((z) => clear("parking-small", x, z)))) continue;
            origin = at;
            break search;
        }
    const [x, z] = origin!;
    middle = [x, z];
    const row = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => addStructure(world, "parking-large", [x + (i - 3.5) * 7.5, z], 0) as Parking);
    tools = [SmallSpreader, MediumSpreader, LargeSpreader, SmallSprayer, MediumSprayer, LargeSprayer].map((Model, i) => buyVehicle(world, row[i]!, Model) as CareTool);
    tractors = [UtilityTractor, RowCropTractor].map((Model, i) => buyVehicle(world, row[i + 6]!, Model) as Tractor);
    field = createField(world, [[x - 60, z + 50], [x + 60, z + 50], [x + 60, z + 130], [x - 60, z + 130]]);
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

test("the six machines stand folded in their spaces, drawn from their models", async () => {
    const { world } = app;
    for (const tool of tools) {
        expect(vehicleView(world, tool).rig).not.toBeNull();
        expect(tool.open).toBe(0);
    }
    await frame("spreaders", [middle[0] - 18.5, middle[1] + 1], 27, 0.45);
    await frame("sprayers", [middle[0] + 4, middle[1] + 1], 27, 0.45);
});

const JOBS: [index: number, name: string, treatment: Treatment, factor: number][] = [
    [0, "spreader-small", "solid", 1.15],
    [1, "spreader-medium", "solid", 1.15],
    [2, "spreader-large", "solid", 1.15],
    [3, "sprayer-small", "liquid", 1.2],
    [4, "sprayer-medium", "herbicide", 1],
    [5, "sprayer-large", "liquid", 1.2],
];
for (const [index, name, treatment, factor] of JOBS)
    test(`${name} goes out, works the field with ${treatment} and comes home`, async () => {
        const { world } = app;
        const tool = tools[index]!;
        only(tool);
        grow();
        const { growth } = field;
        const bay = [...tool.position];
        const before = growth!.yield;
        const cover = weedCover(growth!, today(world));
        expect(cover).toBeGreaterThan(0.2);
        expect(startTreatment(world, field.id, treatment)).toBe(true);
        const driver = tool instanceof CropCare ? tractors.find((t) => t.task)! : tool;
        // The bulk spreader is too heavy, loaded, for the smaller tractor.
        if (index === 2) expect(driver).toBeInstanceOf(RowCropTractor);
        if (driver === tool) expect(status()).toBe("travelling");
        until(() => status() === "working", () => status() === "travelling" && expect(tool.open).toBe(0));
        if (tool.folds) {
            until(() => tool.open > 0.55);
            if (index === 5) await frame(`${name}-unfolding`, tool.position, 24, tool.heading + 0.9);
        }
        const inside = () => Math.abs(tool.position[0] - middle[0]) < 50 && Math.abs(tool.position[1] - middle[1] - 90) < 30;
        until(() => tool.applying && inside() && treatStatus(world, field.id).state === "working" && (treatStatus(world, field.id) as { progress: number }).progress > 0.35, () => tool.applying && expect(tool.ready).toBe(true));
        expect(harvestProblem(world, field.id)).toBe(treatment === "herbicide" ? "It is being sprayed" : "It is being fertilized");
        // It works only once all of the field has had it.
        expect(growth!.yield).toBe(before);
        expect(field.fertilized).toBeNull();
        await frame(`${name}-working`, tool.position, 15 + tool.toolWidth * 0.55, tool.heading + 2.5);
        until(() => status() === "returning");
        if (treatment === "herbicide") expect(growth!.sprayed).not.toBeNull();
        else expect(field.fertilized).toBe(treatment);
        expect(growth!.yield / before).toBeCloseTo(factor, 9);
        only(tool);
        for (const v of [tool, driver]) if (!v.task) v.task = "Returning to its space";
        until(() => !tool.task && !driver.task);
        expect(Math.hypot(tool.position[0] - bay[0]!, tool.position[1] - bay[1]!)).toBeLessThan(0.5);
        expect([tool.open, tool.engaged, driver.engaged]).toEqual([0, false, false]);
    });

test("weeds stand in the crop, wither once sprayed, and cost what they took until then", async () => {
    const { world } = app;
    only(null);
    grow(4.6, 0.45);
    const { growth } = field;
    const at: Point2 = [middle[0], middle[1] + 90];
    await frame("weeds-before", at, 26, 0.5);
    await frame("weeds-above", at, 170, 0.5);
    const lost = weedLoss(growth!, today(world));
    expect(lost).toBeGreaterThan(0.01);
    growth!.sprayed = today(world);
    world.resource(Clock).elapsed += 0.2 * MONTH;
    world.step(1 / 60);
    expect(weedCover(growth!, today(world))).toBe(0);
    expect(weedLoss(growth!, growth!.ripe)).toBe(lost);
    await frame("weeds-after", at, 26, 0.5);
});

test("a machine whose field is cleared turns round, the one with an engine of its own too", () => {
    const { world } = app;
    for (const tool of [tools[5]!, tools[3]!]) {
        only(tool);
        grow();
        expect(startTreatment(world, field.id, "liquid")).toBe(true);
        until(() => tool.applying);
        setCrop(world, field.id, null);
        until(() => !tool.task && tractors.every((t) => !t.task), () => expect(tool.applying && tool.ready && tool.open === 0).toBe(false));
        expect([tool.open, tool.engaged]).toEqual([0, false]);
        expect(field.fertilized).toBeNull();
        expect(world.resource(Treating).jobs).toHaveLength(0);
    }
});

test("a rotation has its crop fertilized and sprayed by itself, unless it is told not to", () => {
    const { world } = app;
    for (const tool of tools) Object.assign(tool, { task: null, engaged: false });
    const rotation = world.resource(Rotations).list[0]!;
    setCare(world, rotation.id, "herbicide", false);
    grow(3.4);
    assignRotation(world, [field.id], rotation.id);
    until(() => field.fertilized !== null && idle());
    // The widest sprayer goes, which needs no tractor.
    expect(field.fertilized).toBe("liquid");
    until(() => today(world) % 12 > 4, () => expect(treatStatus(world, field.id).state).toBe("none"), 1500);
    expect(field.growth!.sprayed).toBeNull();
    setCare(world, rotation.id, "herbicide", true);
    until(() => field.growth!.sprayed !== null && idle());
    expect(world.resource(Treating).waiting).toHaveLength(0);
});
