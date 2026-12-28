import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { pointerMove, pressButton, pressKey, releaseButton, releaseKey } from "@dylanebert/shallot/input";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Build, setBrush, setTool } from "../src/build";
import { addCorner, Fields, finishField, setCrop } from "../src/fields";
import { CROP, Ground } from "../src/terrain/ground";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { RtsCamera } from "../src/rts-camera";
import {
    BRUSH_CORE,
    DEFAULT_SETTINGS,
    heightAt,
    PRESETS,
    RESOLUTION,
    regenerate,
    resetTerrainEdits,
    Terrain,
} from "../src/terrain";
import { placeBarnNear } from "./structures-helpers";
import { startInSummer } from "./dates";
import { projectToScreen } from "../src/view/screen";

// Shapes the ground through the build menu as a player would: T for the terrain tools, the left button
// held over the ground, Shift to lower. Checks the edits land in the deformation layer, keep soft edges,
// survive slider changes, clear on a new seed, and carry buildings and field statistics with them.
// Run by path: `bun test ./tests/terrain-tools.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 3);
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureTerrainTools",
                dependencies: [GamePlugin],
                initialize(world) {
                    attachTexture(world, world.resource(RtsCamera).camera, { width: WIDTH, height: HEIGHT });
                },
            },
        ],
    });
    // These check the tools themselves; planning, paying and waiting are in economy.node.ts.
    app.world.resource(Intake).sandbox = true;
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    startInSummer(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, size: 1024, seed: 1234 });
    step(10);
});
afterAll(() => app?.dispose());

function step(frames = 1) {
    for (let i = 0; i < frames; i++) app.world.step(1 / 60);
}

function look(x: number, z: number, distance: number) {
    const camera = app.world.resource(RtsCamera);
    camera.focusX = camera.shownX = x;
    camera.focusZ = camera.shownZ = z;
    camera.shownY = ground(x, z); // or the view would drift between aiming and pressing
    camera.distance = camera.shownDistance = distance;
    step(3);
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

const map = () => app.world.resource(Terrain).map!;
const ground = (x: number, z: number) => heightAt(map(), x, z);

function key(code: string) {
    pressKey(app.world, code);
    step();
    releaseKey(app.world, code);
    step();
}

/**
 * Point at a ground point and hold the left button there for `seconds`, optionally with Shift. Steps in
 * 1/15 s frames (the brush scales with frame time) and lets the GPU catch up as it goes: on a software
 * renderer, queued frames would otherwise delay the next capture past the test timeout.
 */
async function hold(x: number, z: number, seconds: number, shift = false) {
    const s = projectToScreen(app.world, app.world.resource(RtsCamera).camera, [x, Math.max(ground(x, z), 0), z]);
    expect(s).not.toBeNull();
    pointerMove(app.world, { x: s![0], y: s![1], hover: true });
    step();
    if (shift) pressKey(app.world, "ShiftLeft");
    pressButton(app.world, "left");
    for (let f = 0; f < Math.round(seconds * 15); f++) {
        app.world.step(1 / 15);
        if (f % 5 === 4) await app.world.gpu.device.queue.onSubmittedWorkDone();
    }
    releaseButton(app.world, "left");
    step();
    if (shift) releaseKey(app.world, "ShiftLeft");
    await app.world.gpu.device.queue.onSubmittedWorkDone();
}

/** Steepest neighbour-to-neighbour slope across a line through (x, z) along x, in meters per meter. */
function steepest(x: number, z: number, reach: number): number {
    const cell = map().settings.size / (RESOLUTION - 1);
    let worst = 0;
    for (let u = x - reach; u < x + reach; u += cell)
        worst = Math.max(worst, Math.abs(ground(u + cell, z) - ground(u, z)) / cell);
    return worst;
}

/**
 * The sharpest bend along x through (x, z): the largest change in slope from one sample to the next, in
 * meters per meter. A step or crease shows up as a jump in slope; a smooth bank, however steep, does not.
 */
function sharpest(x: number, z: number, reach: number): number {
    const cell = map().settings.size / (RESOLUTION - 1);
    let worst = 0;
    let previous: number | null = null;
    for (let u = x - reach; u < x + reach; u += cell) {
        const slope = (ground(u + cell, z) - ground(u, z)) / cell;
        if (previous !== null) worst = Math.max(worst, Math.abs(slope - previous));
        previous = slope;
    }
    return worst;
}

/** A dry spot whose ground varies by at least `relief` m within `radius` m, but is never below `floor` m. */
function findSpot(relief: number, radius: number, floor = 1, exclude: [number, number][] = []): [number, number] {
    const half = map().settings.size / 2 - radius - 10;
    for (let x = -half; x <= half; x += 6)
        for (let z = -half; z <= half; z += 6) {
            if (exclude.some(([ex, ez]) => Math.hypot(x - ex, z - ez) < radius * 3)) continue;
            let low = Infinity;
            let high = -Infinity;
            for (let u = -radius; u <= radius; u += 2)
                for (let v = -radius; v <= radius; v += 2) {
                    const h = ground(x + u, z + v);
                    low = Math.min(low, h);
                    high = Math.max(high, h);
                }
            if (low > floor && high - low >= relief) return [x, z];
        }
    throw new Error("no such spot on this map");
}

let raised: [number, number] = [0, 0];
let raisedBy = 0;

test("T cycles the terrain tools; flatten levels a hillside to where the stroke began, with soft edges", async () => {
    const world = app.world;
    key("KeyT");
    expect(world.resource(Build).tool).toBe("flatten");
    setBrush(world, { radius: 12, strength: 0.6 });
    const spot = findSpot(4, 12);
    look(spot[0], spot[1], 45);
    const target = ground(spot[0], spot[1]);
    const terrain = world.resource(Terrain);
    const settled = terrain.settled;
    await hold(spot[0], spot[1], 2.5);
    // Levelled across the core of the brush, up to the cells that straddle its edge.
    const core = 12 * BRUSH_CORE - 1.5 * (map().settings.size / (RESOLUTION - 1));
    for (const [u, v] of [
        [0, 0],
        [core, 0],
        [-core, 0],
        [0, core],
        [0, -core],
    ] as const)
        expect(Math.abs(ground(spot[0] + u, spot[1] + v) - target)).toBeLessThan(0.15);
    console.info("flatten at", spot, "to", target.toFixed(2), "steepest", steepest(spot[0], spot[1], 16).toFixed(2));
    // No cliffs where it meets the hillside.
    expect(steepest(spot[0], spot[1], 16)).toBeLessThan(1.6);
    // The stroke ended with the button: the rest of the game caught up once.
    expect(terrain.settled).toBe(settled + 1);
    expect(terrain.edited).toBe(true);
    await frame("flatten");
});

test("raise lifts the ground under the brush; Shift lowers it; smooth wears down a bump", async () => {
    const world = app.world;
    key("KeyT");
    expect(world.resource(Build).tool).toBe("raise");
    setBrush(world, { radius: 10, strength: 0.5 });
    raised = findSpot(0, 10, 1.5, [[0, 0]]);
    look(raised[0], raised[1], 70);
    const before = ground(raised[0], raised[1]);
    const outside = ground(raised[0] + 14, raised[1]);
    await hold(raised[0], raised[1], 1.5);
    raisedBy = ground(raised[0], raised[1]) - before;
    console.info("raised by", raisedBy.toFixed(2));
    expect(raisedBy).toBeGreaterThan(2.5);
    // Nothing changes past the brush.
    expect(ground(raised[0] + 14, raised[1])).toBeCloseTo(outside, 5);
    expect(steepest(raised[0], raised[1], 14)).toBeLessThan(1.2);
    await frame("raise");

    // Shift lowers: a second, smaller mound beside it, pressed down again.
    const beside: [number, number] = [raised[0], raised[1] + 25];
    const start = ground(...beside);
    await hold(beside[0], beside[1], 1);
    expect(ground(...beside)).toBeGreaterThan(start + 1.5);
    await hold(beside[0], beside[1], 2, true);
    expect(ground(...beside)).toBeLessThan(start - 1);

    // Smooth: the sharp-topped mound gets lower and gentler.
    key("KeyT");
    expect(world.resource(Build).tool).toBe("smooth");
    setBrush(world, { radius: 6, strength: 1 });
    const peak = ground(raised[0], raised[1]);
    await hold(raised[0], raised[1], 2);
    console.info("smoothed peak", peak.toFixed(2), "→", ground(raised[0], raised[1]).toFixed(2));
    expect(ground(raised[0], raised[1])).toBeLessThan(peak - 0.05);
    raisedBy = ground(raised[0], raised[1]) - before;
    key("KeyT");
    expect(world.resource(Build).tool).toBeNull();
});

test("edits stay through slider changes, clear with a new seed, and Reset edits removes them", async () => {
    const world = app.world;
    const terrain = world.resource(Terrain);
    const offset = (x: number, z: number) => ground(x, z) - baseAt(x, z);
    const baseAt = (x: number, z: number) => {
        const size = map().settings.size;
        const i = Math.round((x / size + 0.5) * (RESOLUTION - 1));
        const j = Math.round((z / size + 0.5) * (RESOLUTION - 1));
        return terrain.base![j * RESOLUTION + i]!;
    };
    const before = offset(raised[0], raised[1]);
    expect(before).toBeGreaterThan(1);
    // Taller hills under the same seed: the mound stays on top of the new ground.
    regenerate(world, { landHeight: (terrain.settings.landHeight ?? 5) + 1 });
    expect(terrain.edited).toBe(true);
    expect(offset(raised[0], raised[1])).toBeCloseTo(before, 3);

    resetTerrainEdits(world);
    expect(terrain.edited).toBe(false);
    expect(offset(raised[0], raised[1])).toBeCloseTo(0, 5);

    // Edit again, then a new seed: a new landscape, so the edits go.
    setTool(world, "raise");
    look(raised[0], raised[1], 70);
    await hold(raised[0], raised[1], 1);
    setTool(world, null);
    expect(terrain.edited).toBe(true);
    regenerate(world, { seed: 99 });
    expect(terrain.edited).toBe(false);
    expect(terrain.offsets.every((v) => v === 0)).toBe(true);
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, size: 1024, seed: 1234 });
});

test("buildings settle onto edited ground, and field statistics follow the edits", async () => {
    const world = app.world;
    const barn = placeBarnNear(world, [0, 0]);
    const floor = barn.floor;
    setTool(world, "raise");
    setBrush(world, { radius: 25, strength: 1 });
    look(barn.position[0], barn.position[1], 90);
    await hold(barn.position[0], barn.position[1], 1);
    setTool(world, null);
    console.info("barn floor", floor.toFixed(2), "→", barn.floor.toFixed(2));
    expect(barn.floor).toBeGreaterThan(floor + 2);
    await frame("barn-on-mound");

    // A field on flat ground, then a mound raised inside it: its highest point goes up.
    const spot = findSpot(0, 20, 1.5, [barn.position]);
    setTool(world, "field");
    for (const [u, v] of [
        [-20, -20],
        [20, -20],
        [20, 20],
        [-20, 20],
    ] as const)
        addCorner(world, spot[0] + u, spot[1] + v);
    const field = finishField(world)!;
    expect(field).not.toBeNull();
    const fields = world.resource(Fields);
    const version = fields.version;
    const peak = Math.max(...[0, 5, -5].map((d) => ground(spot[0] + d, spot[1])));
    setTool(world, "raise");
    setBrush(world, { radius: 10, strength: 1 });
    look(spot[0], spot[1], 80);
    await hold(spot[0], spot[1], 1.5);
    setTool(world, null);
    expect(fields.version).toBeGreaterThan(version);
    expect(ground(spot[0], spot[1])).toBeGreaterThan(peak + 3);
});

test("a pad flattened into the side of a raised hill is level, and meets the hill without a cliff", async () => {
    const world = app.world;
    resetTerrainEdits(world);
    const hill = findSpot(0, 30, 1.5, [[0, 0]]);
    setTool(world, "raise");
    setBrush(world, { radius: 30, strength: 1 });
    look(hill[0], hill[1], 90);
    await hold(hill[0], hill[1], 1.6);
    const top = ground(hill[0], hill[1]);
    // A pad cut into the flank, at the flank's height where the stroke starts.
    const flank: [number, number] = [hill[0] + 13, hill[1]];
    const level = ground(...flank);
    console.info("hill top", top.toFixed(1), "pad at", level.toFixed(1));
    expect(top - level).toBeGreaterThan(2);
    setTool(world, "flatten");
    setBrush(world, { radius: 9, strength: 1 });
    await hold(flank[0], flank[1], 2);
    for (const [u, v] of [
        [0, 0],
        [2.5, 0],
        [-2.5, 0],
        [0, 2.5],
        [0, -2.5],
    ] as const)
        expect(Math.abs(ground(flank[0] + u, flank[1] + v) - level)).toBeLessThan(0.15);
    // Cut into a steep hillside the pad needs banks, but they are smooth: no step or crease at its rim.
    // (A step the height of the bank would bend the slope by several meters per meter in one sample.)
    const bend = sharpest(flank[0], flank[1], 12);
    console.info("steepest bank", steepest(flank[0], flank[1], 12).toFixed(2), "sharpest bend", bend.toFixed(2));
    expect(steepest(flank[0], flank[1], 12)).toBeLessThan(3);
    expect(bend).toBeLessThan(1.5);
    setTool(world, null);
    pointerMove(world, { x: 0, y: 0, hover: false });
    const camera = world.resource(RtsCamera);
    look(hill[0] + 10, hill[1], 60);
    camera.yaw = camera.shownYaw = -Math.PI / 2;
    step(3);
    await frame("hill-and-pad");
});

test("on a full-size map, the brush grows to suit it, mountains keep their height, and flooded wheat goes", async () => {
    const world = app.world;
    setBrush(world, { radius: 3, strength: 1 });
    regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, mountainHeight: 400, seed: 1234 });
    const heights = map().heights;
    let k = 0;
    for (let i = 0; i < heights.length; i++) if (heights[i]! > heights[k]!) k = i;
    const size = map().settings.size;
    const at = (i: number) => (i / (RESOLUTION - 1) - 0.5) * size;
    const peak: [number, number] = [at(k % RESOLUTION), at(Math.floor(k / RESOLUTION))];
    const top = map().max;
    expect(top).toBeGreaterThan(150);
    setTool(world, "raise");
    look(peak[0], peak[1], 200);
    expect(world.resource(Build).brush.radius).toBe(12);
    await hold(peak[0], peak[1], 1);
    expect(map().max).toBeGreaterThan(top + 1);

    // A hollow dug into a wheat field below the water line: no wheat grows there any more.
    const spot = findSpot(0, 30, 3);
    setTool(world, "field");
    for (const [u, v] of [[-40, -40], [40, -40], [40, 40], [-40, 40]] as const) addCorner(world, spot[0] + u, spot[1] + v);
    const field = finishField(world)!;
    setTool(world, null);
    setCrop(world, field.id, "wheat");
    step(2);
    const { cover } = world.resource(Ground);
    const crop = (x: number, z: number) => cover.get(cover.cell(x), cover.cell(z)) & CROP;
    expect(crop(...spot)).toBe(CROP);
    look(spot[0], spot[1], 120);
    setTool(world, "raise");
    setBrush(world, { radius: 20, strength: 1 });
    await hold(spot[0], spot[1], 4, true);
    step(2);
    expect(ground(...spot)).toBeLessThan(1);
    expect(crop(...spot)).toBe(0);
    expect(crop(spot[0] + 35, spot[1] + 35)).toBe(CROP);
    setTool(world, null);
    await frame("flooded-wheat");
});
