import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, Transform, type World } from "@dylanebert/shallot";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { deleteField, Fields } from "../src/fields";
import { Picture } from "../src/picture";
import { GamePlugin } from "../src/game";
import { deleteRoad, Roads } from "../src/roads";
import { RtsCamera } from "../src/rts-camera";
import { pick } from "../src/selection";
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
import { placeBarnNear } from "../src/sim/places";
import { setMonth, startInSummer } from "../src/sim/dates";
import { VegetationView } from "../src/vegetation/view";
import { restDrawing, takePicture } from "./picture";
import { addCorner, finishField, startDrawing } from "../src/fields/draft";
import { addRoadPoint, finishRoad, startRoad } from "../src/roads/draft";
import { rulesOf } from "../src/protocol/local";

// Trees, bushes and grass in the full renderer: that they show, make way for fields, roads and buildings,
// and follow terrain edits. Run by path: `bun test ./tests/vegetation.node.ts`.
// SHALLOT_CAPTURE_DIR also writes the frames as PPM images.
setDefaultTimeout(TIMEOUT.node * 3);
const WIDTH = Number(process.env.SHALLOT_CAPTURE_WIDTH ?? 480);
const HEIGHT = Math.round((WIDTH * 9) / 16);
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
    startInSummer(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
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
    const image = await takePicture(app.world, { width: WIDTH, height: HEIGHT }, name);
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
const map = () => rules.resource(Terrain).map!;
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
    setVegetation(rules, { trees: 0, bushes: 0 });
    const grassOnly = await frame("vegetation-grass-only");
    expect(state().plants.size).toBe(0);
    expect(difference(all, grassOnly)).toBeGreaterThan(0.15);
    app.world.resource(Picture).grass = 0;
    const bare = await frame("vegetation-bare");
    expect(difference(grassOnly, bare)).toBeGreaterThan(0.1);
    setVegetation(rules, DEFAULT_VEGETATION);
    app.world.resource(Picture).grass = 0.7;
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
        setMonth(rules, month);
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
    finishField(world);
    const field = rules.resource(Fields).list.at(-1)!;
    pick(world, null);
    look(spot[0], spot[1], 45);
    const cleared = await frame("vegetation-field");
    expect(near(spot[0], spot[1], 12).length).toBe(0);
    // No grass inside the field either: turning grass off changes nothing within its outline.
    world.resource(Picture).grass = 0;
    expect(difference(cleared, await frame("vegetation-field-no-grass"), 0.18)).toBeLessThan(0.01);
    world.resource(Picture).grass = 0.7;
    deleteField(rules, field.id);
    world.step(0);
    world.step(0);
    expect(rules.resource(Fields).list.length).toBe(0);
    expect(near(spot[0], spot[1], 12).length).toBe(before);

    startRoad(world, "dirt-road");
    addRoadPoint(world, spot[0] - 14, spot[1]);
    addRoadPoint(world, spot[0] + 14, spot[1]);
    finishRoad(world);
    const road = [...rules.resource(Roads).graph.roads.keys()].at(-1)!;
    expect(road).toBeGreaterThan(0);
    world.step(0);
    for (const p of near(spot[0], spot[1], 12)) expect(Math.abs(p.z - spot[1])).toBeGreaterThan(4);
    await frame("vegetation-road");
    deleteRoad(rules, road);
    world.step(0);
    expect(near(spot[0], spot[1], 12).length).toBe(before);
});

test("plants and grass ride the ground while it is raised, and go when it floods", async () => {
    const world = app.world;
    const spot = forest(30);
    look(spot[0], spot[1], 50);
    const flat = await frame("vegetation-before-raise");
    const terrain = rules.resource(Terrain);
    const plant = near(spot[0], spot[1], 1)[0]!;
    const count = near(spot[0], spot[1], 5).length;
    const brush = { radius: 14, strength: 1 };
    const stroke = startStroke(terrain.map!.heights, "raise");
    const y = plant.y;
    for (let i = 0; i < 10; i++) deformTerrain(rules, spot, brush, stroke, 0.1);
    // Mid-stroke, before anything settles: still the same plants, standing on the new ground.
    expect(difference(flat, await frame("vegetation-raised"), 0.4)).toBeGreaterThan(0.1);
    expect(near(spot[0], spot[1], 5).length).toBe(count);
    expect(plant.y).toBeGreaterThan(y + 3);
    expect(world.storage(Transform).translation.y.get(plant.entity)).toBeCloseTo(heightAt(map(), plant.x, plant.z), 3);

    stroke.lower = true;
    for (let i = 0; i < 100; i++) deformTerrain(rules, spot, brush, stroke, 0.1);
    settleTerrain(rules);
    await frame("vegetation-flooded");
    expect(near(spot[0], spot[1], 5).length).toBe(0);
    resetTerrainEdits(rules);
    world.step(0);
    expect(near(spot[0], spot[1], 5).length).toBe(count);
});

test("a barn stands clear of plants and grass", async () => {
    const world = app.world;
    const barn = placeBarnNear(rules, forest(40), 20);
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
    regenerate(rules, { ...DEFAULT_SETTINGS, size: 8192, seed: 1234 });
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
