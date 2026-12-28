import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, Transform } from "@dylanebert/shallot";
import { pointerMove, pressButton, releaseButton } from "@dylanebert/shallot/input";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { today } from "../src/economy/clock";
import { type Crop, Fields, GRAINS, plant, polygonArea, setCrop, standingRipe, statsFor } from "../src/fields";
import { countCells } from "../src/fields/cover";
import { Crops } from "../src/fields/crops";
import { advanceHarvest, Harvest, harvestProblem, harvestStatus, startHarvest } from "../src/fields/harvest";
import { setTool } from "../src/build";
import { buyVehicle, deleteStructure, placeBarnNear } from "./structures-helpers";
import { CombineHarvester, Vehicles } from "../src/vehicles";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import { DEFAULT_SETTINGS, heightAt, PRESETS, regenerate, Terrain } from "../src/terrain";
import { CROP, CUT, Ground } from "../src/terrain/ground";
import { startInSummer } from "./dates";
import { poseVehicle, vehicleView } from "../src/view/vehicles";
import { ModelAssets } from "../src/assets";
import { projectToScreen } from "../src/view/screen";

// Draws a field through real pointer input on the rendered terrain, then checks the tint, the selection
// and the stats. Run by path: `bun test ./tests/fields.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node);
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureFields",
                dependencies: [GamePlugin],
                initialize(world) {
                    attachTexture(world, world.resource(RtsCamera).camera, { width: WIDTH, height: HEIGHT });
                },
            },
        ],
    });
    // Screen coordinates for clicks match the captured frame.
    // These check the tools themselves; planning, paying and waiting are in economy.node.ts.
    app.world.resource(Intake).sandbox = true;
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    startInSummer(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    const camera = app.world.resource(RtsCamera);
    camera.focusX = camera.shownX = 0;
    camera.focusZ = camera.shownZ = 0;
    camera.distance = camera.shownDistance = 140;
    step(10);
});
afterAll(() => app?.dispose());

function step(frames = 1) {
    for (let i = 0; i < frames; i++) app.world.step(1 / 60);
}

async function frame(name: string) {
    step(4);
    const image = await captureTexture(app.world, app.world.resource(RtsCamera).camera);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) {
        const header = `P6\n${image.width} ${image.height}\n255\n`;
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/${name}.ppm`, new Blob([header, rgb]));
    }
    return image;
}

/** Click the ground point (x, z) through the input devices, as a player would. */
async function clickGround(x: number, z: number) {
    const map = app.world.resource(Terrain).map!;
    const camera = app.world.resource(RtsCamera).camera;
    const screen = projectToScreen(app.world, camera, [x, heightAt(map, x, z), z])!;
    expect(screen).not.toBeNull();
    pointerMove(app.world, { x: screen[0], y: screen[1], hover: true });
    pressButton(app.world, "left");
    step();
    releaseButton(app.world, "left");
    step();
    await Bun.sleep(400); // the double-click window runs on real time
}

function meanColor(rgba: Uint8ClampedArray, x0: number, y0: number, radius: number) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = y0 - radius; y <= y0 + radius; y++)
        for (let x = x0 - radius; x <= x0 + radius; x++) {
            const i = (Math.round(y) * WIDTH + Math.round(x)) * 4;
            sum[0] += rgba[i]!;
            sum[1] += rgba[i + 1]!;
            sum[2] += rgba[i + 2]!;
            n++;
        }
    return sum.map((v) => v / n);
}

const CORNERS: [number, number][] = [
    [-30, -20],
    [25, -25],
    [30, 20],
    [-25, 25],
];

function fieldCenterOnScreen(): [number, number] {
    const map = app.world.resource(Terrain).map!;
    const camera = app.world.resource(RtsCamera).camera;
    const s = projectToScreen(app.world, camera, [0, heightAt(map, 0, 0), 0])!;
    return [s[0], s[1]];
}

let empty: Uint8ClampedArray;

test("clicking four corners and the first again creates a field", async () => {
    empty = (await frame("fields-empty")).rgba.slice();
    setTool(app.world, "field");
    for (const [x, z] of CORNERS) await clickGround(x, z);
    const state = app.world.resource(Fields);
    expect(state.draft.length).toBe(4);
    await clickGround(CORNERS[0]![0], CORNERS[0]![1]);
    expect(state.mode).toBe("idle");
    expect(state.list.length).toBe(1);
    const field = state.list[0]!;
    // Picking lands within a fraction of a cell of the intended corners.
    expect(Math.abs(polygonArea(field.points) - polygonArea(CORNERS)) / polygonArea(CORNERS)).toBeLessThan(0.03);
    expect(state.selected).toBe(field.id);
});

test("the field is tinted, selected and outlined in the frame", async () => {
    const selected = (await frame("fields-selected")).rgba;
    const [cx, cy] = fieldCenterOnScreen();
    const before = meanColor(empty, cx, cy, 6);
    const after = meanColor(selected, cx, cy, 6);
    console.info("field center before / after", before.map(Math.round), after.map(Math.round));
    expect(Math.abs(after[0]! - before[0]!) + Math.abs(after[1]! - before[1]!) + Math.abs(after[2]! - before[2]!)).toBeGreaterThan(20);

    // Clicking outside clears the selection, and the selection highlight leaves the frame.
    await clickGround(80, 80);
    expect(app.world.resource(Fields).selected).toBe(0);
    const idle = (await frame("fields-idle")).rgba;
    const unselected = meanColor(idle, cx, cy, 6);
    expect(unselected[0]).toBeLessThan(after[0]!);
    // Tilled soil is brown where the grass was green.
    console.info("field soil", unselected.map(Math.round));
    expect(before[1]).toBeGreaterThan(before[0]!);
    expect(unselected[0]).toBeGreaterThan(unselected[1]!);
    expect(unselected[1]).toBeGreaterThan(unselected[2]!);

    // Clicking inside selects it again.
    await clickGround(0, 0);
    expect(app.world.resource(Fields).selected).toBe(app.world.resource(Fields).list[0]!.id);
});

test("the selected field reports size, terrain and soil statistics", () => {
    const state = app.world.resource(Fields);
    const stats = statsFor(app.world, state.selected)!;
    console.info("field stats", JSON.stringify({ ...stats, soil: stats.soil && { ...stats.soil } }));
    expect(Math.abs(stats.area - polygonArea(CORNERS))).toBeLessThan(10);
    expect(stats.surfaceArea).toBeGreaterThanOrEqual(stats.area);
    expect(stats.perimeter).toBeGreaterThan(200);
    expect(stats.soil).not.toBeNull();
    const soil = stats.soil!;
    expect(soil.sand + soil.silt + soil.clay).toBeCloseTo(100, 0);
    expect(soil.fertility).toBeGreaterThan(0);
    expect(stats.crops.length).toBeGreaterThan(0);
});

test("planting wheat grows a golden crop, and clearing it returns the soil", async () => {
    const state = app.world.resource(Fields);
    const id = state.list[0]!.id;
    const crops = app.world.resource(Crops);
    selectField(0);
    const bare = (await frame("fields-bare")).rgba.slice();
    const [cx, cy] = fieldCenterOnScreen();

    setCrop(app.world, id, "wheat");
    const wheat = (await frame("fields-wheat")).rgba;
    const cover = app.world.resource(Ground).cover;
    const sown = countCells(cover, state.list[0]!, CROP);
    expect(sown.set / sown.total).toBeGreaterThan(0.95);
    expect(crops.used.some((n) => n > 0)).toBe(true);
    const soil = meanColor(bare, cx, cy, 8);
    const crop = meanColor(wheat, cx, cy, 8);
    console.info("soil / wheat", soil.map(Math.round), crop.map(Math.round), "tiles", crops.used);

    // Up close the stalks and ears are visible, with soil showing between them.
    const camera = app.world.resource(RtsCamera);
    camera.distance = camera.shownDistance = 12;
    step(4);
    await frame("fields-wheat-close");
    camera.distance = camera.shownDistance = 140;
    // Ripe wheat: brighter than the soil, yellow (red and green well above blue).
    expect(crop[0]! + crop[1]!).toBeGreaterThan((soil[0]! + soil[1]!) * 1.3);
    expect(crop[1]! - crop[2]!).toBeGreaterThan(25);

    setCrop(app.world, id, null);
    const cleared = (await frame("fields-cleared")).rgba;
    expect(countCells(cover, state.list[0]!, CROP).set).toBe(0);
    expect(crops.used.every((n) => n === 0)).toBe(true);
    const back = meanColor(cleared, cx, cy, 8);
    expect(Math.abs(back[0]! - soil[0]!) + Math.abs(back[1]! - soil[1]!)).toBeLessThan(12);
}, TIMEOUT.node * 3);

test("every crop is green while it grows, and ripens to a color of its own", async () => {
    const { world } = app;
    const { id } = world.resource(Fields).list[0]!;
    const now = today(world);
    const [cx, cy] = fieldCenterOnScreen();
    const shown = async (crop: Crop, ripe: number) => {
        plant(world, id, crop, { ...standingRipe(crop, now), sown: ripe - 5, ripe });
        return meanColor((await frame(`crop-${crop}-${ripe > now ? "green" : "ripe"}`)).rgba, cx, cy, 8);
    };
    const ripe: number[][] = [];
    for (const crop of GRAINS) {
        const [red, green] = await shown(crop, now + 1.5);
        expect(green!).toBeGreaterThan(red! * 1.1);
        const color = await shown(crop, now);
        expect(color[0]!).toBeGreaterThan(color[1]!);
        for (const other of ripe) expect(Math.hypot(...color.map((v, i) => v - other[i]!))).toBeGreaterThan(8);
        ripe.push(color);
    }
    // Grass alone is cut green.
    const [red, green] = await shown("grass", now);
    expect(green!).toBeGreaterThan(red! * 1.1);
    console.info("ripe", GRAINS.map((crop, i) => `${crop} ${ripe[i]!.map(Math.round)}`).join(", "));
    setCrop(world, id, null);
    step();
}, TIMEOUT.node * 4);

test("a harvester covers the field and cuts the wheat it drives over", async () => {
    const { world } = app;
    const id = world.resource(Fields).list[0]!.id;
    setCrop(world, id, "wheat");
    const camera = world.resource(RtsCamera);
    camera.distance = camera.shownDistance = 140;
    const wheat = (await frame("harvest-before")).rgba.slice();
    const harvest = world.resource(Harvest);

    // Harvesting needs a combine parked in a barn.
    expect(harvestProblem(world, id)).toBe("Buy a combine in the shop");
    expect(startHarvest(world, id)).toBe(false);
    const barn = placeBarnNear(world, [0, 0]);
    const bought = buyVehicle(world, barn, CombineHarvester)!;
    expect(bought).not.toBeNull();
    const bay = barn.bayPose(0);
    expect(startHarvest(world, id)).toBe(true);
    expect(startHarvest(world, id)).toBe(false); // one harvester per field
    const job = harvest.jobs.find((j) => j.field === id)!;
    const harvester = job.vehicle;
    expect(harvester === bought).toBe(true);
    expect(harvestStatus(world, id).state).toBe("travelling");
    // Drawn from its glTF model: one entity per primitive, and the model's size is the combine's.
    const model = world.resource(ModelAssets).models.get(harvester.asset!)!;
    expect(model).toBeDefined();
    expect(vehicleView(world, harvester).rig).not.toBeNull();
    expect(vehicleView(world, harvester).entities.length).toBe(model.primitives.length);
    const { min, max } = model.bounds;
    const scale = harvester.modelScale;
    console.info("combine model", model.primitives.length, "primitives", min, max);
    expect((max[0] - min[0]) * scale).toBeCloseTo(harvester.harvestWidth, 0); // the header sets the width
    expect((max[2] - min[2]) * scale).toBeCloseTo(harvester.length, 0);
    expect(max[1] * scale).toBeCloseTo(harvester.height, 0);
    expect(max[2] * scale).toBeLessThanOrEqual(harvester.reach / 2); // the cut reaches past the header
    const entities = [...vehicleView(world, harvester).entities];
    expect(world.resource(Vehicles).list).toContain(harvester);
    console.info("harvest route", harvester.path.length, "waypoints", job.total.toFixed(0), "m");
    /** Fast-forward until the field work has come `fraction` of the way, or the combine is back home. */
    const runUntil = (fraction: number) => {
        for (let i = 0; i < 3000; i++) {
            const status = harvestStatus(world, id);
            if (status.state === "done" || (status.state === "harvesting" && status.progress >= fraction)) return i;
            if (status.state === "none") return -1;
            advanceHarvest(world, 1);
        }
        return -1;
    };

    const { cover } = world.resource(Ground);
    const field = world.resource(Fields).list[0]!;
    const fieldCells = () => {
        const { set, total } = countCells(cover, field, CUT);
        return set / total;
    };

    const seconds = runUntil(0.5);
    console.info("seconds to half way", seconds);
    expect(seconds).toBeGreaterThan(0);
    const half = harvestStatus(world, id);
    expect(half.state).toBe("harvesting");
    if (half.state === "harvesting") expect(half.progress).toBeGreaterThan(0.4);
    // The model is placed facing the way it drives: the header leads and the wheels stand on the ground.
    poseVehicle(world, harvester);
    const translation = world.storage(Transform).translation;
    const at = (name: string) => {
        const i = model.primitives.findIndex((p) => p.node === name);
        const e = vehicleView(world, harvester).entities[i]!;
        return [translation.x.get(e), translation.y.get(e), translation.z.get(e)] as const;
    };
    const ahead = (p: readonly number[]) =>
        (p[0]! - harvester.position[0]) * Math.sin(harvester.shownHeading) +
        (p[2]! - harvester.position[1]) * Math.cos(harvester.shownHeading);
    console.info("header / rear wheel ahead of center", ahead(at("Header")), ahead(at("Wheel_Rear_L")));
    expect(ahead(at("Header"))).toBeGreaterThan(1);
    expect(ahead(at("Wheel_Rear_L"))).toBeLessThan(-2);
    const ground = heightAt(world.resource(Terrain).map!, harvester.position[0], harvester.position[1]);
    expect(at("Wheel_Front_L")[1] - ground).toBeCloseTo(0.735 * harvester.modelScale, 0);
    const halfCut = fieldCells();
    console.info("cut at half way", halfCut.toFixed(3));
    expect(halfCut).toBeGreaterThan(0.25);
    expect(halfCut).toBeLessThan(0.75);
    const midway = (await frame("harvest-half")).rgba.slice();
    camera.focusX = camera.shownX = harvester.position[0];
    camera.focusZ = camera.shownZ = harvester.position[1];
    camera.distance = camera.shownDistance = 45;
    await frame("harvest-half-close");
    camera.focusX = camera.shownX = 0;
    camera.focusZ = camera.shownZ = 0;
    camera.distance = camera.shownDistance = 140;

    // Part of the field changed from gold wheat to stubble.
    let changed = 0;
    for (let i = 0; i < wheat.length; i += 4)
        if (Math.abs(wheat[i]! - midway[i]!) + Math.abs(wheat[i + 1]! - midway[i + 1]!) > 30) changed++;
    console.info("pixels changed half way", changed);
    expect(changed).toBeGreaterThan(1500);

    const rest = runUntil(1.01);
    console.info("seconds for the second half", rest);
    expect(harvestStatus(world, id).state).toBe("done");
    // Back in its bay, parked facing out, free for the next job.
    expect(harvester.moving).toBe(false);
    expect(harvester.task).toBeNull();
    expect(Math.hypot(harvester.position[0] - bay.at[0], harvester.position[1] - bay.at[1])).toBeLessThan(0.01);
    expect(Math.cos(harvester.heading - bay.heading)).toBeCloseTo(1, 6);
    const allCut = fieldCells();
    console.info("cut when done", allCut.toFixed(4));
    expect(allCut).toBe(1);

    // Nothing left standing, the cells along the field's outline included.
    let standing = 0;
    for (const page of cover.pages.values()) for (const v of page.data) if (v & CROP && !(v & CUT)) standing++;
    expect(standing).toBe(0);
    camera.focusX = camera.shownX = field.points[0]![0];
    camera.focusZ = camera.shownZ = field.points[0]![1];
    camera.distance = camera.shownDistance = 30;
    await frame("harvest-edge");
    camera.focusX = camera.shownX = 0;
    camera.focusZ = camera.shownZ = 0;
    camera.distance = camera.shownDistance = 140;
    const done = (await frame("harvest-done")).rgba;
    const [cx, cy] = fieldCenterOnScreen();
    const before = meanColor(wheat, cx, cy, 8);
    const after = meanColor(done, cx, cy, 8);
    console.info("center wheat / stubble", before.map(Math.round), after.map(Math.round));
    // Stubble is paler and much less saturated than ripe wheat.
    expect(after[0]! - after[2]!).toBeLessThan(before[0]! - before[2]! - 30);

    // Turning the crop off forgets the harvest and the cut; the combine stays parked in its barn.
    setCrop(world, id, null);
    step(3);
    expect(harvest.jobs.length).toBe(0);
    expect(countCells(cover, field, CUT).set).toBe(0);
    for (const entity of entities) expect(world.exists(entity)).toBe(true);
    expect(world.resource(Vehicles).list).toContain(harvester);
    expect(deleteStructure(world, barn.id)).toBe(true);
    step();
    for (const entity of entities) expect(world.exists(entity)).toBe(false);
    expect(world.resource(Vehicles).list).not.toContain(harvester);
}, TIMEOUT.node * 3);

function selectField(id: number) {
    app.world.resource(Fields).selected = id;
    app.world.resource(Fields).version++;
}
