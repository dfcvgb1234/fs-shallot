import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { newWorld, GamePlugin } from "../src/game";
import { RtsCamera } from "../src/rts-camera";

// A full-renderer capture of the generated island. Run by path: `bun test ./tests/terrain.node.ts`.
// Set SHALLOT_CAPTURE_DIR to also write the frames as PPM images.
setDefaultTimeout(TIMEOUT.node);
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureTerrain",
                dependencies: [GamePlugin],
                initialize(world) {
                    attachTexture(world, world.resource(RtsCamera).camera, { width: WIDTH, height: HEIGHT });
                },
            },
        ],
    });
    console.info("terrain adapter", app.world.gpu.adapter);
});
afterAll(() => app?.dispose());

async function frame(name: string) {
    for (let i = 0; i < 4; i++) app.world.step(1 / 60);
    const image = await captureTexture(app.world, app.world.resource(RtsCamera).camera);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) {
        const header = `P6\n${image.width} ${image.height}\n255\n`;
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++)
            rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/${name}.ppm`, new Blob([header, rgb]));
    }
    return image;
}

/** Classify pixels by hue into the terrain's four surface colors plus water. */
function surfaces(rgba: Uint8ClampedArray) {
    const counts = { sand: 0, grass: 0, stone: 0, snow: 0, water: 0 };
    for (let i = 0; i < rgba.length; i += 4) {
        const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (min > 180 && max - min < 40) counts.snow++;
        else if (g > r && g > b && g - b > 20) counts.grass++;
        else if (r > b + 30 && g > b + 20 && r >= g) counts.sand++;
        else if (b > r + 25 && b >= g) counts.water++;
        else if (max - min < 25) counts.stone++;
    }
    return counts;
}

test("the overview shows sand, grass, stone, snow and water", async () => {
    const { world } = app;
    newWorld(world, 1234);
    const camera = world.resource(RtsCamera);
    camera.distance = camera.shownDistance = 210;
    const image = await frame("overview");
    const counts = surfaces(image.rgba);
    console.info("surface pixels", counts);
    for (const key of ["sand", "grass", "stone", "snow", "water"] as const)
        expect(counts[key]).toBeGreaterThan(50);
});

test("a zoomed-in RTS view keeps the ground in frame", async () => {
    const camera = app.world.resource(RtsCamera);
    camera.distance = camera.shownDistance = 45;
    camera.focusX = camera.shownX = 20;
    camera.focusZ = camera.shownZ = 30;
    const image = await frame("closeup");
    const counts = surfaces(image.rgba);
    console.info("closeup pixels", counts);
    expect(counts.grass + counts.stone + counts.sand + counts.snow).toBeGreaterThan(WIDTH * HEIGHT * 0.3);
    camera.distance = camera.shownDistance = 210;
});

test("regenerating with another seed changes the frame", async () => {
    const before = await frame("seed-a");
    newWorld(app.world, 98765);
    const after = await frame("seed-b");
    let changed = 0;
    for (let i = 0; i < before.rgba.length; i += 4)
        if (Math.abs(before.rgba[i]! - after.rgba[i]!) > 20) changed++;
    expect(changed / (WIDTH * HEIGHT)).toBeGreaterThan(0.1);
});
