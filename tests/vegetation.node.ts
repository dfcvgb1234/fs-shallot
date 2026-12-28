import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, Transform } from "@dylanebert/shallot";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { addCorner, deleteField, Fields, finishField, selectField, startDrawing } from "../src/fields";
import { GamePlugin } from "../src/game";
import { addRoadPoint, deleteRoad, finishRoad, startRoad } from "../src/roads";
import { RtsCamera } from "../src/rts-camera";
import {
    DEFAULT_SETTINGS,
    deformTerrain,
    heightAt,
    PRESETS,
    regenerate,
    resetTerrainEdits,
    settleTerrain,
    startStroke,
    Terrain,
} from "../src/terrain";
import { DEFAULT_VEGETATION, setVegetation } from "../src/vegetation";
import { placeBarnNear } from "./structures-helpers";
import { setMonth, startInSummer } from "./dates";
import { VegetationView } from "../src/vegetation/view";

// Trees, bushes and grass in the full renderer: that they show, make way for fields, roads and buildings,
// and follow terrain edits. Run by path: `bun test ./tests/vegetation.node.ts`.
// SHALLOT_CAPTURE_DIR also writes the frames as PPM images.
setDefaultTimeout(TIMEOUT.node * 3);
const WIDTH = Number(process.env.SHALLOT_CAPTURE_WIDTH ?? 480);
const HEIGHT = Math.round((WIDTH * 9) / 16);
let app: Awaited<ReturnType<typeof openGpuApp>>;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureVegetation",
                dependencies: [GamePlugin],
                initialize(world) {
                    attachTexture(world, world.resource(RtsCamera).camera, { width: WIDTH, height: HEIGHT });
                },
            },
        ],
    });
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    startInSummer(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
});
afterAll(() => app?.dispose());

function look(x: number, z: number, distance: number, yaw = Math.PI / 4) {
    const camera = app.world.resource(RtsCamera);
    camera.focusX = camera.shownX = x;
    camera.focusZ = camera.shownZ = z;
    camera.shownY = heightAt(map(), x, z);
    camera.distance = camera.shownDistance = distance;
    camera.yaw = camera.shownYaw = yaw;
}

/** Render a frame. Two frames compared pixel by pixel should hold still: steps take no time here. */
async function frame(name: string) {
    for (let i = 0; i < 4; i++) app.world.step(0);
    const image = await captureTexture(app.world, app.world.resource(RtsCamera).camera);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) {
        const header = `P6\n${image.width} ${image.height}\n255\n`;
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/${name}.ppm`, new Blob([header, rgb]));
    }
    return image.rgba;
}

/** Share of pixels that differ between two frames, within a centered box covering `part` of each side. */
function difference(a: Uint8ClampedArray, b: Uint8ClampedArray, part = 1): number {
    let changed = 0;
    let total = 0;
    for (let y = Math.floor((HEIGHT * (1 - part)) / 2); y < (HEIGHT * (1 + part)) / 2; y++)
        for (let x = Math.floor((WIDTH * (1 - part)) / 2); x < (WIDTH * (1 + part)) / 2; x++) {
            const k = (y * WIDTH + x) * 4;
            total++;
            if (Math.abs(a[k]! - b[k]!) + Math.abs(a[k + 1]! - b[k + 1]!) + Math.abs(a[k + 2]! - b[k + 2]!) > 24) changed++;
        }
    return changed / total;
}

const state = () => app.world.resource(VegetationView);
const map = () => app.world.resource(Terrain).map!;
const near = (x: number, z: number, r: number) =>
    [...state().plants.values()].filter((p) => Math.hypot(p.x - x, p.z - z) < r);

/** Where the most trees stand within `radius`, away from the map's edge. */
function forest(radius: number): [number, number] {
    let best: [number, number] = [0, 0];
    let most = 0;
    for (const p of state().plants.values()) {
        if (p.kind !== "tree" || Math.max(Math.abs(p.x), Math.abs(p.z)) > map().settings.size / 2 - radius - 15) continue;
        const count = near(p.x, p.z, radius).length;
        if (count > most) {
            most = count;
            best = [p.x, p.z];
        }
    }
    return best;
}

test("trees, bushes and grass each show in the frame", async () => {
    const spot = forest(20);
    const count = (kind: string) => [...state().plants.values()].filter((p) => p.kind === kind).length;
    console.info("trees", count("tree"), "bushes", count("bush"), "forest at", spot);
    expect(count("tree")).toBeGreaterThan(200);
    expect(count("bush")).toBeGreaterThan(50);
    look(spot[0], spot[1], 260);
    await frame("vegetation-start");
    look(spot[0], spot[1], 55);
    const all = await frame("vegetation-forest");
    setVegetation(app.world, { trees: 0, bushes: 0 });
    const grassOnly = await frame("vegetation-grass-only");
    expect(state().plants.size).toBe(0);
    expect(difference(all, grassOnly)).toBeGreaterThan(0.15);
    setVegetation(app.world, { grass: 0 });
    const bare = await frame("vegetation-bare");
    expect(difference(grassOnly, bare)).toBeGreaterThan(0.1);
    setVegetation(app.world, DEFAULT_VEGETATION);
    look(spot[0] + 14, spot[1] + 14, 22);
    await frame("vegetation-close");
    // Back as it was: the same plants grow again.
    look(spot[0], spot[1], 55);
    expect(difference(all, await frame("vegetation-again"))).toBeLessThan(0.01);
});

test("the forest turns in autumn, stands in snow in winter, and is green again in summer", async () => {
    const spot = forest(20);
    look(spot[0], spot[1], 55);
    const mean = (rgba: Uint8ClampedArray) => [0, 1, 2].map((c) => rgba.reduce((sum, v, i) => (i % 4 === c ? sum + v : sum), 0) / (WIDTH * HEIGHT));
    const at = async (month: number, name: string) => {
        setMonth(app.world, month);
        return (await frame(`season-${name}`)).slice();
    };
    const summer = await at(5, "summer");
    const [sr, sg, sb] = mean(summer);
    const [ar, ag] = mean(await at(9, "autumn"));
    const [wr, wg, wb] = mean(await at(0, "winter"));
    console.info("summer", sr, sg, "autumn", ar, ag, "winter", wr, wg, wb);
    expect(sg!).toBeGreaterThan(sr! * 1.2);
    expect(ar! / ag!).toBeGreaterThan((sr! / sg!) * 1.15);
    expect(wr! + wg! + wb!).toBeGreaterThan((sr! + sg! + sb!) * 1.4);
    expect(difference(summer, await at(5, "summer-again"))).toBeLessThan(0.01);
});

test("a field and a road clear the plants in their way, and they grow back", async () => {
    const world = app.world;
    const spot = forest(30);
    look(spot[0], spot[1], 45);
    world.step(0);
    const before = near(spot[0], spot[1], 12).length;
    expect(before).toBeGreaterThan(2);
    startDrawing(world);
    for (const [u, v] of [[-15, -15], [15, -15], [15, 15], [-15, 15]] as const) addCorner(world, spot[0] + u, spot[1] + v);
    const field = finishField(world)!;
    selectField(world, 0);
    look(spot[0], spot[1], 45);
    const cleared = await frame("vegetation-field");
    expect(near(spot[0], spot[1], 12).length).toBe(0);
    // No grass inside the field either: turning grass off changes nothing within its outline.
    setVegetation(world, { grass: 0 });
    expect(difference(cleared, await frame("vegetation-field-no-grass"), 0.18)).toBeLessThan(0.01);
    setVegetation(world, DEFAULT_VEGETATION);
    deleteField(world, field.id);
    world.step(0);
    world.step(0);
    expect(world.resource(Fields).list.length).toBe(0);
    expect(near(spot[0], spot[1], 12).length).toBe(before);

    startRoad(world, "dirt-road");
    addRoadPoint(world, spot[0] - 14, spot[1]);
    addRoadPoint(world, spot[0] + 14, spot[1]);
    const road = finishRoad(world);
    expect(road).toBeGreaterThan(0);
    world.step(0);
    for (const p of near(spot[0], spot[1], 12)) expect(Math.abs(p.z - spot[1])).toBeGreaterThan(4);
    await frame("vegetation-road");
    deleteRoad(world, road);
    world.step(0);
    expect(near(spot[0], spot[1], 12).length).toBe(before);
});

test("plants and grass ride the ground while it is raised, and go when it floods", async () => {
    const world = app.world;
    const spot = forest(30);
    look(spot[0], spot[1], 50);
    const flat = await frame("vegetation-before-raise");
    const terrain = world.resource(Terrain);
    const plant = near(spot[0], spot[1], 1)[0]!;
    const count = near(spot[0], spot[1], 5).length;
    const brush = { radius: 14, strength: 1 };
    const stroke = startStroke(terrain.map!.heights, "raise");
    const y = plant.y;
    for (let i = 0; i < 10; i++) deformTerrain(world, spot, brush, stroke, 0.1);
    // Mid-stroke, before anything settles: still the same plants, standing on the new ground.
    expect(difference(flat, await frame("vegetation-raised"), 0.4)).toBeGreaterThan(0.1);
    expect(near(spot[0], spot[1], 5).length).toBe(count);
    expect(plant.y).toBeGreaterThan(y + 3);
    expect(world.storage(Transform).translation.y.get(plant.entity)).toBeCloseTo(heightAt(map(), plant.x, plant.z), 3);

    stroke.lower = true;
    for (let i = 0; i < 100; i++) deformTerrain(world, spot, brush, stroke, 0.1);
    settleTerrain(world);
    await frame("vegetation-flooded");
    expect(near(spot[0], spot[1], 5).length).toBe(0);
    resetTerrainEdits(world);
    world.step(0);
    expect(near(spot[0], spot[1], 5).length).toBe(count);
});

test("a barn stands clear of plants and grass", async () => {
    const world = app.world;
    const barn = placeBarnNear(world, forest(40), 20);
    world.step(0);
    for (const p of state().plants.values()) {
        expect(barn.contains(p.x, p.z, 2)).toBe(false);
        expect(barn.inYard(p.x, p.z)).toBe(false);
    }
    look(barn.position[0], barn.position[1], 50, barn.heading);
    await frame("vegetation-barn");
});

test("the largest map keeps its plants within bounds, near and far", async () => {
    const world = app.world;
    regenerate(world, { ...DEFAULT_SETTINGS, size: 8192, seed: 1234 });
    for (const distance of [260, 1200, 6000]) {
        look(0, 0, distance);
        world.step(0); // the camera moves
        const start = performance.now();
        world.step(0); // the plants follow, at the latest
        console.info("8192 m from", distance, "m:", state().plants.size, "plants,", (performance.now() - start).toFixed(0), "ms");
        expect(state().plants.size).toBeGreaterThan(300);
        expect(state().plants.size).toBeLessThan(25_000);
        await frame(`vegetation-8192-${distance}`);
    }
    // Every plant drawn stands on the ground of its own map.
    for (const p of state().plants.values()) expect(p.y).toBeCloseTo(heightAt(map(), p.x, p.z), 3);
});
