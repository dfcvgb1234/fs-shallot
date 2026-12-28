import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, Transform } from "@dylanebert/shallot";
import { pointerMove, pressButton, pressKey, releaseButton, releaseKey } from "@dylanebert/shallot/input";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Areas, deleteArea, setSurface, surfaceAt } from "../src/areas";
import { Barriers, deleteBarrier, deleteGate } from "../src/barriers";
import { Build, select, selectAt, setTool, type Tool } from "../src/build";
import { Fields } from "../src/fields";
import type { Point2 } from "../src/fields/geometry";
import { GamePlugin } from "../src/game";
import { Picture } from "../src/picture";
import { Intake } from "../src/planning/intake";
import { addRoadPoint, deleteRoad, finishRoad, Roads } from "../src/roads";
import { RtsCamera } from "../src/rts-camera";
import { deleteStructure, moveGhost, placeStructure, type StructureKind, Structures } from "../src/structures";
import { DEFAULT_SETTINGS, Ground, heightAt, PRESETS, regenerate, type Surface, Terrain } from "../src/terrain";
import { Planted, type PlantedPlant, restorePlants, setVegetation, Vegetation } from "../src/vegetation";
import { startInSummer } from "./dates";
import { projectToScreen } from "../src/view/screen";
import { BarrierViews } from "../src/barriers/view";
import { PlantedView } from "../src/vegetation/planted-view";
import { VegetationView } from "../src/vegetation/view";

// Builds a farmyard as a player would, with clicks and keys: ground areas, farm buildings, a hedge, fences, a
// gate, trees and bushes; then clears plants and takes everything away again.
// Run by path: `bun test ./tests/decorations.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 4);
const WIDTH = Number(process.env.SHALLOT_CAPTURE_WIDTH ?? 480);
const HEIGHT = Math.round((WIDTH * 9) / 16);
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** middle of the farmyard */
let site: Point2 = [0, 0];

const map = () => app.world.resource(Terrain).map!;
const at = (x: number, z: number): Point2 => [site[0] + x, site[1] + z];

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureDecorations",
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
    // Shadows are nearly half the cost of a frame on a software GPU, and no check here is about them.
    if (!process.env.SHALLOT_CAPTURE_DIR)
        app.world.resource(Picture).shadows = "off";
    site = findSite();
    look(0, 0, 130);
});
afterAll(() => app?.dispose());

/** The most level dry square of 120 m on the map. */
function findSite(): Point2 {
    let best: Point2 = [0, 0];
    let least = Infinity;
    for (let x = -380; x <= 380; x += 20)
        for (let z = -380; z <= 380; z += 20) {
            const heights: number[] = [];
            for (let u = -60; u <= 60; u += 10) for (let v = -60; v <= 60; v += 10) heights.push(heightAt(map(), x + u, z + v));
            const low = Math.min(...heights);
            if (low > 4 && Math.max(...heights) - low < least) [best, least] = [[x, z], Math.max(...heights) - low];
        }
    expect(least).toBeLessThan(6);
    return best;
}

function step(frames = 1) {
    for (let i = 0; i < frames; i++) app.world.step(1 / 60);
}

/** Look at a point of the farmyard. */
function look(x: number, z: number, distance: number, yaw = 0.5) {
    const camera = app.world.resource(RtsCamera);
    const [wx, wz] = at(x, z);
    camera.focusX = camera.shownX = wx;
    camera.focusZ = camera.shownZ = wz;
    camera.shownY = heightAt(map(), wx, wz);
    camera.distance = camera.shownDistance = distance;
    camera.yaw = camera.shownYaw = yaw;
    step();
    // Plants further off come and go over the next frames.
    const vegetation = app.world.resource(VegetationView);
    for (let i = 0; vegetation.recheck; i++) {
        if (i > 1000) throw new Error("the plants never settle");
        step();
    }
}

/** Render a frame; time stands still, so two frames differ only by what changed. */
async function frame(name: string) {
    // Without the pointer over it, nothing is highlighted.
    pointerMove(app.world, { x: 0, y: 0, hover: false });
    for (let i = 0; i < 2; i++) app.world.step(0);
    const image = await captureTexture(app.world, app.world.resource(RtsCamera).camera);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) {
        const header = `P6\n${image.width} ${image.height}\n255\n`;
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/decor-${name}.ppm`, new Blob([header, rgb]));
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

function point(x: number, z: number) {
    const [wx, wz] = at(x, z);
    const s = projectToScreen(app.world, app.world.resource(RtsCamera).camera, [wx, heightAt(map(), wx, wz), wz])!;
    pointerMove(app.world, { x: s[0], y: s[1], hover: true });
}

/** Click a point of the farmyard; the next click makes a double-click only after a `quick` one. */
function click(x: number, z: number, quick = false) {
    point(x, z);
    pressButton(app.world, "left");
    step();
    releaseButton(app.world, "left");
    step();
    if (quick) return;
    // As if the double-click window had passed.
    app.world.resource(Areas).lastClick.time = app.world.resource(Barriers).lastClick.time = -1;
}

function key(code: string) {
    pressKey(app.world, code);
    step();
    releaseKey(app.world, code);
    step();
}

const tool = () => app.world.resource(Build).tool;

function drawArea(surface: Surface, corners: Point2[]) {
    setTool(app.world, surface);
    for (const c of corners) click(...c);
    key("Enter");
    expect(app.world.resource(Areas).message).toBe("");
    return app.world.resource(Areas).list.at(-1)!;
}

function build(kind: StructureKind, x: number, z: number, heading = 0) {
    setTool(app.world, kind);
    app.world.resource(Structures).heading = heading;
    moveGhost(app.world, at(x, z));
    expect(app.world.resource(Structures).problem).toBe("");
    const structure = placeStructure(app.world)!;
    setTool(app.world, null);
    return structure;
}

const surface = (x: number, z: number) => surfaceAt(app.world.resource(Ground).areas, ...at(x, z));

test("P steps through the surfaces; clicks outline an area, and a click on the first corner closes it", async () => {
    const seen: Tool[] = [];
    for (let i = 0; i < 5; i++) {
        key("KeyP");
        seen.push(tool());
    }
    expect(seen).toEqual(["asphalt", "gravel", "dirt", "grass", null]);

    const before = await frame("bare");
    key("KeyP");
    for (const c of [[-28, -8], [8, -8], [8, 26], [-28, 26]] as Point2[]) click(...c);
    expect(app.world.resource(Areas).draft).toHaveLength(4);
    click(-28, -8);
    expect(tool()).toBeNull();
    const [yard] = app.world.resource(Areas).list;
    expect(yard!.points).toHaveLength(4);
    expect(app.world.resource(Areas).selected).toBe(yard!.id);
    expect(surface(-10, 10)).toBe("asphalt");
    select(app.world, null);
    const after = await frame("asphalt");
    expect(difference(before, after)).toBeGreaterThan(0.03);
});

test("a double-click closes an area with that corner, and corners snap to those already there", async () => {
    setTool(app.world, "gravel");
    click(8.3, -7.8);
    click(42, -8);
    click(42, 26);
    click(8.2, 25.8, true);
    click(8.2, 25.8);
    const areas = app.world.resource(Areas);
    expect(areas.list).toHaveLength(2);
    const [yard, lot] = areas.list;
    expect(lot!.points).toHaveLength(4);
    expect(lot!.points[0]).toEqual(yard!.points[1]!);
    expect(lot!.points[3]).toEqual(yard!.points[2]!);
    // No ground shows between them.
    for (const x of [7, 8, 9]) expect(surface(x, 10)).not.toBeNull();
});

test("mown grass has no blades and no trees; clicking an area selects it, and its surface can change", async () => {
    look(-30, -30, 26);
    const wild = await frame("meadow");
    setTool(app.world, null);
    look(0, 0, 130);
    const lawn = drawArea("grass", [[-52, -50], [-8, -50], [-8, -10], [-52, -10]]);
    drawArea("dirt", [[12, -50], [48, -50], [48, -12], [12, -12]]);
    select(app.world, null);
    look(-30, -30, 26);
    const mown = await frame("lawn");
    expect(difference(wild, mown, 0.4)).toBeGreaterThan(0.2);
    // Grass turned off altogether looks the same there: there was none left.
    setVegetation(app.world, { grass: 0 });
    const none = await frame("lawn-no-grass");
    setVegetation(app.world, { grass: 0.7 });
    expect(difference(mown, none, 0.4)).toBeLessThan(0.01);
    const [x0, z0] = at(-52, -50);
    const inside = [...app.world.resource(VegetationView).plants.values()].filter((p) => p.x > x0 && p.x < x0 + 44 && p.z > z0 && p.z < z0 + 40);
    expect(inside).toHaveLength(0);

    look(0, 0, 130);
    click(-30, -30);
    expect(app.world.resource(Areas).selected).toBe(lawn.id);
    setSurface(app.world, lawn.id, "gravel");
    step();
    expect(surface(-30, -30)).toBe("gravel");
    setSurface(app.world, lawn.id, "grass");
    step();
    expect(surface(-30, -30)).toBe("grass");
    select(app.world, null);
});

test("every farm building can be placed on the areas", async () => {
    look(0, 0, 130);
    const before = await frame("before-buildings");
    build("farmhouse", -31, -30);
    build("livestock-barn", -10, 18, Math.PI);
    build("silo", 13, 21);
    build("silo", 13, 11);
    build("hay-shelter", 32, 19, Math.PI);
    build("greenhouse", 30, -40);
    build("slurry-tank", 40, -22);
    build("shed", -13, -44);
    expect(app.world.resource(Structures).list).toHaveLength(8);
    select(app.world, null);
    expect(difference(before, await frame("buildings"))).toBeGreaterThan(0.02);
    // Buildings don't overlap.
    setTool(app.world, "shed");
    moveGhost(app.world, at(-31, -30));
    expect(app.world.resource(Structures).problem).toBe("Overlaps another building");
    setTool(app.world, null);
});

test("hedges and fences are drawn with clicks; a gate opens one, and a road goes through", async () => {
    const barriers = app.world.resource(Barriers);
    look(0, 0, 130);
    const seen: Tool[] = [];
    for (let i = 0; i < 5; i++) {
        key("KeyH");
        seen.push(tool());
    }
    expect(seen).toEqual(["hedge", "wood-fence", "wire-fence", "gate", null]);
    const before = await frame("before-fences");

    // Around the lawn: the corners snap to the area's, and a click on the start closes the line.
    key("KeyH");
    for (const c of [[-52, -50], [-8, -50], [-8, -10], [-52, -10], [-52, -50]] as Point2[]) click(...c);
    expect(barriers.list).toHaveLength(1);
    const [hedge] = barriers.list;
    expect(hedge!.points).toHaveLength(5);
    expect(hedge!.points.slice(0, 4)).toEqual(app.world.resource(Areas).list[2]!.points);

    setTool(app.world, "wood-fence");
    for (const c of [[12, -12], [48, -12], [48, 26]] as Point2[]) click(...c);
    key("Enter");
    setTool(app.world, "wire-fence");
    for (const c of [[-52, 32], [48, 32]] as Point2[]) click(...c);
    key("Enter");
    expect(barriers.list.map((b) => b.type)).toEqual(["hedge", "wood-fence", "wire-fence"]);

    const panels = () => app.world.resource(BarrierViews).pieces.get(hedge!.id)!.filter((p) => p.kind === "panel").length;
    const whole = panels();
    setTool(app.world, "gate");
    click(-24, -10);
    expect(hedge!.gates).toHaveLength(1);
    expect(panels()).toBeLessThan(whole);
    click(0, 5);
    expect(barriers.message).toBe("Point at a hedge or fence");
    key("Escape");
    expect(tool()).toBeNull();
    expect(difference(before, await frame("fences"))).toBeGreaterThan(0.01);

    // Clicking the gate selects the gate, elsewhere the hedge.
    selectAt(app.world, ...at(-24, -10));
    expect(barriers.selectedGate).toBe(hedge!.gates[0]!.id);
    selectAt(app.world, ...at(-45, -10));
    expect([barriers.selected, barriers.selectedGate]).toEqual([hedge!.id, 0]);
    select(app.world, null);

    // A road through the wire fence leaves it open while it is there.
    const wire = barriers.list[2]!;
    const wirePieces = () => app.world.resource(BarrierViews).pieces.get(wire.id)!.length;
    const closed = wirePieces();
    setTool(app.world, "dirt-road");
    addRoadPoint(app.world, ...at(-20, 26));
    addRoadPoint(app.world, ...at(-20, 58));
    const road = finishRoad(app.world);
    setTool(app.world, null);
    expect(road).toBeGreaterThan(0);
    step();
    expect(wirePieces()).toBeLessThan(closed);
    deleteRoad(app.world, road);
    step();
    expect(wirePieces()).toBe(closed);
    expect(app.world.resource(Roads).graph.roads.size).toBe(0);

    // Every piece stands on the ground.
    const { translation } = app.world.storage(Transform);
    for (const pieces of app.world.resource(BarrierViews).pieces.values())
        for (const { entity, from, to } of pieces)
            expect(Math.abs(translation.y.get(entity) - (heightAt(map(), ...from) + heightAt(map(), ...to)) / 2)).toBeLessThan(1e-3);
});

test("N plants a tree per click and Backspace takes it back; nothing is planted in a building or a field", async () => {
    const planted = app.world.resource(Planted);
    look(0, 0, 130);
    key("KeyN");
    expect(tool()).toBe("oak");
    for (const c of [[-46, -44], [-18, -20], [-44, -18]] as Point2[]) click(...c);
    expect(planted.list).toHaveLength(3);
    click(-31, -30);
    expect(planted.problem).toBe("A building is in the way");
    expect(planted.list).toHaveLength(3);
    key("Backspace");
    expect(planted.list).toHaveLength(2);
    setTool(app.world, "birch");
    click(-44, -18);
    setTool(app.world, "flowering-bush");
    for (const x of [-38, -24]) click(x, -22);
    setTool(app.world, "bush");
    click(-20, -46);
    setTool(app.world, "spruce");
    click(-56, 0);
    key("Escape");
    expect(tool()).toBeNull();
    expect(planted.list.map((p) => p.species)).toEqual(["oak", "oak", "birch", "flowering-bush", "flowering-bush", "bush", "spruce"]);
    const { translation } = app.world.storage(Transform);
    const entityOf = (p: PlantedPlant) => app.world.resource(PlantedView).entities.get(p)!;
    for (const p of planted.list) expect(translation.y.get(entityOf(p))).toBeCloseTo(heightAt(map(), p.x, p.z), 3);

    // A shed built over a bush hides it until it is gone.
    const bush = planted.list[5]!;
    const shed = build("shed", -20, -45.5);
    step();
    expect(bush.covered).toBe(true);
    expect(translation.y.get(entityOf(bush))).toBeLessThan(-1e3);
    deleteStructure(app.world, shed.id);
    step();
    expect(bush.covered).toBe(false);
    expect(translation.y.get(entityOf(bush))).toBeCloseTo(heightAt(map(), bush.x, bush.z), 3);

    // The farm, for a look.
    if (!process.env.SHALLOT_CAPTURE_DIR) return;
    for (const [name, x, z, distance, yaw] of [
        ["farm", -4, -8, 105, 0.35],
        ["farm-back", -4, -8, 90, -2.4],
        ["farmhouse", -28, -24, 32, 0.2],
        ["yard", 20, 14, 42, 0.4],
        ["greenhouse", 30, -30, 38, 0.6],
        ["gate", -24, -8, 11, 0.2],
        ["slurry", 40, -22, 34, 0.9],
        ["hay", 30, 12, 34, Math.PI],
    ] as const) {
        look(x, z, distance, yaw);
        await frame(name);
    }
});

test("the clear brush removes natural and planted plants, which stay gone until restored", async () => {
    const vegetation = app.world.resource(VegetationView);
    setVegetation(app.world, { trees: 0.5 });
    step();
    // The thickest wood near the yard.
    let wood: Point2 = [0, 0];
    let most = 0;
    for (let x = -300; x <= 300; x += 20)
        for (let z = -300; z <= 300; z += 20) {
            const count = [...vegetation.plants.values()].filter((p) => Math.hypot(p.x - site[0] - x, p.z - site[1] - z) < 20).length;
            if (count > most && Math.hypot(x, z) > 90) [wood, most] = [[x, z], count];
        }
    expect(most).toBeGreaterThan(8);
    const [wx, wz] = at(...wood);
    const under = (r: number) => [...vegetation.plants.values()].filter((p) => Math.hypot(p.x - wx, p.z - wz) < r);
    look(wood[0], wood[1], 110);
    const before = await frame("wood");
    const outside = vegetation.plants.size - under(15).length;
    key("KeyX");
    expect(tool()).toBe("clear-plants");
    app.world.resource(Build).clearRadius = 15;
    click(...wood);
    expect(under(14.9)).toHaveLength(0);
    // Only what was under the brush went.
    expect(Math.abs(vegetation.plants.size - outside)).toBeLessThanOrEqual(1);
    key("Escape");
    expect(difference(before, await frame("cleared"))).toBeGreaterThan(0.01);
    // More trees on the slider, and the same map again, don't bring them back.
    setVegetation(app.world, { trees: 0.9 });
    step();
    expect(under(14)).toHaveLength(0);
    regenerate(app.world, { hillHeight: map().settings.hillHeight + 1 });
    step(2);
    expect(under(14)).toHaveLength(0);
    restorePlants(app.world);
    step(2);
    expect(under(14).length).toBeGreaterThan(5);

    // The hand-planted ones go too, for good.
    const planted = app.world.resource(Planted);
    const count = planted.list.length;
    look(0, 0, 130);
    setTool(app.world, "clear-plants");
    click(-56, 0);
    setTool(app.world, null);
    expect(planted.list).toHaveLength(count - 1);
});

test("everything survives a new map and comes off again", async () => {
    regenerate(app.world, { seed: 99 });
    step(3);
    expect(app.world.resource(Vegetation).cleared.size).toBe(0);
    expect(surface(-10, 10)).toBe("asphalt");
    const barriers = app.world.resource(Barriers);
    const hedge = barriers.list[0]!;
    deleteGate(app.world, hedge.gates[0]!.id);
    step();
    expect(hedge.gates).toHaveLength(0);
    for (const { id } of [...barriers.list]) deleteBarrier(app.world, id);
    for (const { id } of [...app.world.resource(Areas).list]) deleteArea(app.world, id);
    step(2);
    expect(app.world.resource(BarrierViews).pieces.size).toBe(0);
    expect(app.world.resource(Ground).areas.pages.size).toBe(0);
    expect(app.world.resource(Fields).list).toHaveLength(0);
});
