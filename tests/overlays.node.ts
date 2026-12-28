import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, type World } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Countryside } from "../src/countryside";
import { Land, PLAYER } from "../src/countryside/land";
import { Clock, MONTH } from "../src/economy/clock";
import { center } from "../src/fields";
import { GamePlugin } from "../src/game";
import { Overlay, type OverlayKind } from "../src/overlays";
import { RtsCamera, snapPose } from "../src/rts-camera";
import { DEFAULT_SETTINGS, PRESETS, regenerate } from "../src/terrain";
import { withoutWeather } from "../src/weather";
import { restDrawing, takePicture } from "./picture";
import { rulesOf } from "../src/protocol/local";

// Overlays over sampled land in the full game. Run by path: `bun test ./tests/overlays.node.ts`.
setDefaultTimeout(TIMEOUT.node * 2);
const [WIDTH, HEIGHT] = [960, 540];
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [GamePlugin],
    });
    rules = rulesOf(app.world);
    restDrawing(app.world);
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    rules.resource(Countryside).enabled = true;
    rules.resource(Clock).paused = true;
    withoutWeather(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    for (let i = 0; i < 3; i++) app.world.step(1 / 60);
});
afterAll(() => app?.dispose());

async function frame(name: string, kind: OverlayKind | null) {
    app.world.resource(Overlay).shown = kind;
    for (let i = 0; i < 2; i++) app.world.step(1 / 60);
    const image = await takePicture(app.world, { width: WIDTH, height: HEIGHT }, name);
    return image.rgba.slice();
}

/** Share of the pixels in the middle of the picture, or along its top corners, that differ clearly. */
function differing(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray, [x0, y0, x1, y1]: number[]): number {
    let count = 0;
    for (let y = y0!; y < y1!; y++)
        for (let x = x0!; x < x1!; x++) {
            const p = (y * WIDTH + x) * 4;
            if (Math.abs(a[p]! - b[p]!) + Math.abs(a[p + 1]! - b[p + 1]!) + Math.abs(a[p + 2]! - b[p + 2]!) > 30) count++;
        }
    return count / ((x1! - x0!) * (y1! - y0!));
}

test("sampled land is colored by its soil and by what each crop gives, and no other land is", async () => {
    const { world } = app;
    const { plots } = rules.resource(Land);
    const plot = plots.filter((p) => p.owner === null).reduce((a, b) => (a.usable > b.usable ? a : b));
    plot.owner = PLAYER;
    const [x, z] = center(plot.points);
    Object.assign(world.resource(RtsCamera), { focusX: x, focusZ: z, distance: 900 });
    snapPose(world);
    const middle = [WIDTH / 2 - 60, HEIGHT / 2 - 30, WIDTH / 2 + 60, HEIGHT / 2 + 30];
    const corner = [0, HEIGHT - 80, 120, HEIGHT];

    const bare = await frame("overlay-none", null);
    // Only its outline shows until there is a sample.
    expect(differing(bare, await frame("overlay-unsampled", "soil"), middle)).toBeLessThan(0.05);
    plot.sampledAt = 0;
    const soil = await frame("overlay-soil", "soil");
    expect(differing(bare, soil, middle)).toBeGreaterThan(0.8);
    expect(differing(bare, soil, corner)).toBeLessThan(0.05);
    const oats = await frame("overlay-oats", "oats");
    expect(differing(soil, oats, middle)).toBeGreaterThan(0.5);
    const wheat = await frame("overlay-wheat", "wheat");
    expect(differing(bare, wheat, middle)).toBeGreaterThan(0.5);
    expect(wheat).not.toEqual(oats);
    expect(differing(bare, await frame("overlay-off", null), middle)).toBeLessThan(0.05);

    // In summer, close by, with grass and all.
    rules.resource(Clock).elapsed = 4.5 * MONTH;
    Object.assign(world.resource(RtsCamera), { distance: 120 });
    snapPose(world);
    const near = await frame("overlay-near-none", null);
    expect(differing(near, await frame("overlay-near", "soil"), middle)).toBeGreaterThan(0.5);
});
