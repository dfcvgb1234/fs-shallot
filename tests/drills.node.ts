import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Clock } from "../src/economy/clock";
import { createField, type Field, setCrop } from "../src/fields";
import { countCells } from "../src/fields/cover";
import type { Point2 } from "../src/fields/geometry";
import { FieldWorks } from "../src/fields/crew";
import { Sowing, sowStatus, startSowing } from "../src/fields/sowing";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import { addStructure, buyVehicle, type Parking, placementProblem, type StructureKind, Structures } from "../src/structures";
import { CROP, DEFAULT_SETTINGS, Ground, PRESETS, regenerate } from "../src/terrain";
import { type Drill, LargeSeedDrill, MediumSeedDrill, RowCropTractor, SmallSeedDrill, type Tractor, TrackedTractor, UtilityTractor, Vehicles } from "../src/vehicles";
import { startInSummer } from "./dates";
import { vehicleNode, vehicleView } from "../src/view/vehicles";

// The three seed drills at work in the full game: which tractor takes which, and their wings.
// Run by path: `bun test ./tests/drills.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 60 : 3));
const WIDTH = 960;
const HEIGHT = 540;
let app: Awaited<ReturnType<typeof openGpuApp>>;
let field: Field;
let tractors: Tractor[];
let drills: Drill[];
let middle: Point2;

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

/** Let game time pass, half a second of it a frame, until something is so; `each` looks at every frame. */
function until(done: () => boolean, each = () => {}, limit = 2000): void {
    for (let seconds = 0; !done(); seconds += 0.5) {
        if (seconds >= limit) throw new Error(`still waiting after ${limit} s: ${app.world.resource(Vehicles).list.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
        app.world.resource(Clock).skip = 0.5;
        app.world.step(1 / 60);
        each();
    }
}

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    const { world } = app;
    world.resource(Intake).sandbox = true;
    resizeViewport(world, 0, WIDTH, HEIGHT, 1);
    startInSummer(world);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    world.step(1 / 60);
    // A flat spot for a row of six spaces, and a field in front of it.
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
            if (![0, 1, 2, 3, 4, 5].every((i) => clear("parking-large", (i - 2.5) * 7.5, 0))) continue;
            if (![-60, -30, 0, 30, 60].every((x) => [50, 75, 100, 130].every((z) => clear("parking-small", x, z)))) continue;
            origin = at;
            break search;
        }
    const [x, z] = origin!;
    const row = [0, 1, 2, 3, 4, 5].map((i) => addStructure(world, "parking-large", [x + (i - 2.5) * 7.5, z], 0) as Parking);
    drills = [SmallSeedDrill, MediumSeedDrill, LargeSeedDrill].map((Model, i) => buyVehicle(world, row[i]!, Model) as Drill);
    tractors = [UtilityTractor, RowCropTractor, TrackedTractor].map((Model, i) => buyVehicle(world, row[i + 3]!, Model) as Tractor);
    field = createField(world, [[x - 60, z + 50], [x + 60, z + 50], [x + 60, z + 130], [x - 60, z + 130]])!;
    middle = [x, z];
    world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** How far from the middle of the drill the hinge of its last wing is drawn, and how high above its wheels. */
function hinge(drill: Drill): { out: number; up: number } {
    const { world } = app;
    const at = (vehicleNode(world, drill, "Wing_L_Outer") ?? vehicleNode(world, drill, "Wing_L"))!.translation;
    const body = vehicleNode(world, drill, "Body")!.translation;
    return { out: Math.hypot(at[0] - body[0], at[2] - body[2]), up: at[1] - body[1] };
}

test("the drills stand folded in their spaces, drawn from their models", async () => {
    const { world } = app;
    for (const drill of drills) {
        expect(vehicleView(world, drill).rig).not.toBeNull();
        expect(drill.open).toBe(0);
    }
    await frame("drills", [middle[0] - 11, middle[1] + 1], 27, 0.55);
});

for (const [i, name] of ["small", "medium", "large"].entries())
    test(`the ${name} tractor takes the widest drill it can pull, and sows the whole field with it`, async () => {
        const { world } = app;
        const [tractor, drill] = [tractors[i]!, drills[i]!];
        for (const other of tractors) other.task = other === tractor ? null : "Being washed";
        for (const other of tractors) other.engaged = other !== tractor;
        setCrop(world, field.id, null);
        world.step(1 / 60);
        expect(startSowing(world, field.id, "wheat")).toBe(true);
        const status = () => sowStatus(world, field.id).state;
        const cover = world.resource(Ground).cover;
        const { task } = tractor;
        expect(task).toBe(`Fetching the ${drill.model.toLowerCase()}`);
        until(() => tractor.implement === drill);

        // On the road it is folded and raised, and it moves on only when its wings are out.
        const folded = drill.folds ? hinge(drill) : null;
        until(() => status() === "sowing", () => status() === "travelling" && expect(drill.open).toBe(0));
        if (drill.folds) {
            const { position } = tractor;
            until(() => drill.open > 0.45);
            expect(tractor.position).toEqual(position);
            await frame(`drill-${name}-unfolding`, drill.position, 26, drill.heading + 0.9);
            until(() => drill.open === 1, () => drill.open < 1 && expect(tractor.position).toEqual(position));
        }
        until(() => tractor.working && countCells(cover, field, CROP).set > 1500, () => tractor.working && expect(drill.ready).toBe(true));
        const sown = countCells(cover, field, CROP);
        expect(sown.set).toBeLessThan(sown.total);
        if (folded) {
            const now = hinge(drill);
            if (name === "large") {
                expect(now.out).toBeGreaterThan(folded.out + 2.5);
                expect(now.up).toBeLessThan(folded.up - 2.5);
            }
            // Let down on its wheels, which stay on the ground.
            expect(vehicleNode(world, drill, "Wheel_L")!.translation[1] - vehicleNode(world, drill, "Body")!.translation[1]).toBeGreaterThan(folded.up > 0 ? 0.7 : 0);
        }
        await frame(`drill-${name}-sowing`, drill.position, 14 + drill.sowingWidth * 1.4, drill.heading + 0.7);
        until(() => status() === "returning");
        const { set, total } = countCells(cover, field, CROP);
        expect(set / total).toBeGreaterThan(0.995);
        until(() => drill.ready);
        expect(drill.open).toBe(0);
        until(() => !tractor.task, () => expect(drill.open).toBe(0));
        expect(drill.tractor).toBeNull();
        expect(drill.task).toBeNull();
    });

test("a drill with its wings out folds them before it leaves a cleared field, and stays folded on the way to the next", () => {
    const { world } = app;
    const [tractor, drill] = [tractors[1]!, drills[1]!];
    for (const other of tractors) {
        other.engaged = other !== tractor;
        other.task = other === tractor ? null : "Being washed";
    }
    const status = () => sowStatus(world, field.id).state;
    setCrop(world, field.id, null);
    world.step(1 / 60);
    expect(startSowing(world, field.id, "wheat")).toBe(true);
    until(() => tractor.working && drill.open === 1);
    setCrop(world, field.id, null);
    until(() => !drill.unfold);
    const { position } = tractor;
    until(() => drill.open === 0, () => drill.open > 0 && expect(Math.hypot(tractor.position[0] - position[0], tractor.position[1] - position[1])).toBeLessThan(3));

    // Back on the road it is sent to sow again, without going home first.
    until(() => tractor.speed > 2);
    expect(startSowing(world, field.id, "barley")).toBe(true);
    expect(tractor.implement).toBe(drill);
    until(() => status() === "sowing", () => status() === "travelling" && expect(drill.open).toBe(0));
    until(() => status() === "returning");
    const { set, total } = countCells(world.resource(Ground).cover, field, CROP);
    expect(set / total).toBeGreaterThan(0.995);
    until(() => !tractor.task);
    expect(drill.tractor).toBeNull();
});

test("drills of all three widths share a field, each unfolding for its own strip and folding again after it", () => {
    const { world } = app;
    for (const tractor of tractors) Object.assign(tractor, { engaged: false, task: null });
    setCrop(world, field.id, null);
    world.step(1 / 60);
    const sowing = world.resource(FieldWorks).find((work) => work.machine === "tractor and drill")!;
    expect(startSowing(world, field.id, "wheat")).toBe(true);
    const [first] = world.resource(Sowing).jobs;
    until(() => first!.worked > 60);
    // The first to come gives up lanes on the way, and with them the place it folds at.
    const { workTo } = first!;
    while (sowing.helpProblem(world, field.id) === null) expect(sowing.sendHelp(world, field.id)).toBe(true);
    const jobs = [...world.resource(Sowing).jobs];
    expect(jobs.length).toBe(3);
    expect(first!.workTo).toBeLessThan(workTo);
    until(() => tractors.every((tractor) => !tractor.task), () => {
        for (const { vehicle, tool: drill, workFrom, workTo } of jobs) {
            const inside = vehicle.target >= workFrom && vehicle.target < workTo;
            if (vehicle.speed > 0 && workTo > 0 && drill.tractor === vehicle) expect(drill.open).toBe(drill.folds && inside ? 1 : 0);
        }
    });
    const { set, total } = countCells(world.resource(Ground).cover, field, CROP);
    expect(set / total).toBeGreaterThan(0.995);
    for (const drill of drills) expect([drill.tractor, drill.task, drill.open]).toEqual([null, null, 0]);
});
