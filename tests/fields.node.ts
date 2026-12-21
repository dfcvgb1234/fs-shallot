import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { pointerMove, pressButton, releaseButton } from "@dylanebert/shallot/input";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Fields, polygonArea, startDrawing, statsFor } from "../src/fields";
import { projectToScreen } from "../src/picking";
import { GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";
import { DEFAULT_SETTINGS, heightAt, PRESETS, regenerate, Terrain } from "../src/terrain";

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
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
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
    startDrawing(app.world);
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

    // Clicking inside selects it again.
    await clickGround(0, 0);
    expect(app.world.resource(Fields).selected).toBe(app.world.resource(Fields).list[0]!.id);
});

test("the selected field reports size, terrain and soil statistics", () => {
    const state = app.world.resource(Fields);
    const stats = statsFor(app.world, state.selected)!;
    console.info("field stats", JSON.stringify({ ...stats, soil: stats.soil && { ...stats.soil } }));
    expect(stats.area).toBeGreaterThan(2500);
    expect(stats.surfaceArea).toBeGreaterThanOrEqual(stats.area);
    expect(stats.perimeter).toBeGreaterThan(200);
    expect(stats.soil).not.toBeNull();
    const soil = stats.soil!;
    expect(soil.sand + soil.silt + soil.clay).toBeCloseTo(100, 0);
    expect(soil.fertility).toBeGreaterThan(0);
    expect(stats.crops.length).toBeGreaterThan(0);
});
