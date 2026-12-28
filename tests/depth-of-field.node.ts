import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import { Camera, type World } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView, EffectPasses } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { DepthOfField } from "../src/depth-of-field";
import { setCrop, Fields } from "../src/fields";
import { GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";
import { pick } from "../src/selection";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { startInSummer } from "../src/sim/dates";
import { addCorner, finishField, startDrawing } from "../src/fields/draft";
import { rulesOf } from "../src/protocol/local";

// Renders the same view with depth of field on and off and compares their detail.
// Run by path: `bun test ./tests/depth-of-field.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 4); // each frame is slow on a software renderer
let width = 640;
let height = 360;
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureDepthOfField",
                dependencies: [GamePlugin],
                initialize(world) {
                    attachTexture(world, world.resource(RtsCamera).camera, { width, height });
                },
            },
        ],
    });
    rules = rulesOf(app.world);
    startInSummer(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
});
afterAll(() => app?.dispose());
beforeEach(() => {
    Object.assign(app.world.resource(DepthOfField), { enabled: true, strength: 0.5 });
});

function look(x: number, z: number, distance: number) {
    const camera = app.world.resource(RtsCamera);
    camera.focusX = camera.shownX = x;
    camera.focusZ = camera.shownZ = z;
    camera.distance = camera.shownDistance = distance;
    for (let i = 0; i < 6; i++) app.world.step(1 / 10); // the focus height eases to the ground
}

async function frame(name: string) {
    app.world.step(0);
    const image = await captureTexture(app.world, app.world.resource(RtsCamera).camera);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) {
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
    }
    return image.rgba.slice();
}

/** The same frozen moment with the effect on and off. */
async function pair(name: string) {
    const effect = app.world.resource(DepthOfField);
    effect.enabled = true;
    const on = await frame(`${name}-on`);
    effect.enabled = false;
    const off = await frame(`${name}-off`);
    effect.enabled = true;
    return { on, off };
}

/** Mean green difference between neighbouring pixels, over rows given as shares of the height. */
function detail(rgba: Uint8ClampedArray, top: number, bottom: number) {
    let sum = 0;
    let n = 0;
    for (let y = Math.floor(top * height); y < Math.floor(bottom * height); y++)
        for (let x = Math.floor(width * 0.3); x < width * 0.7; x++) {
            const i = (y * width + x) * 4;
            sum += Math.abs(rgba[i + 1]! - rgba[i + 5]!);
            n++;
        }
    return sum / n;
}

/** Largest channel difference between two frames. */
function difference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
    let most = 0;
    for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i]! - b[i]!));
    return most;
}

const registered = () => app.world.resource(EffectPasses).get(app.world.resource(RtsCamera).camera)?.before.length ?? 0;

function expectFocused({ on, off }: { on: Uint8ClampedArray; off: Uint8ClampedArray }) {
    const middle = detail(on, 0.47, 0.53) / detail(off, 0.47, 0.53);
    const far = detail(on, 0.15, 0.3) / detail(off, 0.15, 0.3);
    const near = detail(on, 0.88, 1) / detail(off, 0.88, 1);
    console.info("detail kept: far", far.toFixed(2), "focus", middle.toFixed(2), "near", near.toFixed(2));
    expect(middle).toBeGreaterThan(0.95);
    expect(far).toBeLessThan(0.7);
    expect(near).toBeLessThan(0.7);
}

test("up close over wheat, the focus stays sharp and the distance and foreground blur", async () => {
    const { world } = app;
    // A field deep enough that wheat fills the frame from bottom to top.
    startDrawing(world);
    for (const [x, z] of [[-35, -35], [35, -35], [35, 35], [-35, 35]] as const) addCorner(world, x, z);
    finishField(world);
    setCrop(rules, rules.resource(Fields).list.at(-1)!.id, "wheat");
    pick(world, null);
    look(5, 5, 22);
    // At this small frame size the default blur is only a pixel or two wide.
    world.resource(DepthOfField).strength = 1;
    expectFocused(await pair("wheat"));
    expect(registered()).toBe(0); // the last frame drew with it off
});

test("strength scales the blur, and zero turns the passes off", async () => {
    const effect = app.world.resource(DepthOfField);
    effect.strength = 1;
    const strong = detail(await frame("wheat-strong"), 0.15, 0.3);
    expect(registered()).toBe(1);
    effect.strength = 0.25;
    expect(detail(await frame("wheat-weak"), 0.15, 0.3)).toBeGreaterThan(strong * 1.1);
    effect.strength = 0;
    await frame("wheat-zero");
    expect(registered()).toBe(0);
});

test("it works without antialiasing, and after the view changes size", async () => {
    const { world } = app;
    const { camera } = world.resource(RtsCamera);
    world.resource(DepthOfField).strength = 1;
    world.storage(Camera).antialias.set(camera, 0);
    expectFocused(await pair("wheat-no-msaa"));
    world.storage(Camera).antialias.set(camera, 1);

    detachView(world, camera);
    width = 501; // odd, so the half-size images round up
    height = 283;
    attachTexture(world, camera, { width, height });
    expectFocused(await pair("wheat-resized"));
    detachView(world, camera);
    width = 640;
    height = 360;
    attachTexture(world, camera, { width, height });
});

test("zoomed out, the frame is untouched and no passes run", async () => {
    look(0, 0, 200);
    const { on, off } = await pair("overview");
    expect(difference(on, off)).toBe(0);
    const effect = app.world.resource(DepthOfField);
    effect.enabled = true;
    app.world.step(0);
    expect(registered()).toBe(0);
});
