import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, type World } from "@dylanebert/shallot";
import { pointerMove, pressButton, pressKey, releaseButton, releaseKey } from "@dylanebert/shallot/input";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Build, setTool } from "../src/build";
import type { Point2 } from "../src/fields/geometry";
import { Intake } from "../src/planning/intake";
import { GamePlugin } from "../src/game";
import { Roads } from "../src/roads";
import { picked } from "../src/selection";
import { RtsCamera } from "../src/rts-camera";
import { DEFAULT_SETTINGS, heightAt, PRESETS, regenerate, Terrain } from "../src/terrain";
import { startInSummer } from "../src/sim/dates";
import { projectToScreen } from "../src/view/screen";
import { restDrawing, takePicture } from "./picture";
import { RoadDraft } from "../src/roads/draft";
import { rulesOf } from "../src/protocol/local";

// Draws curved roads through the build menu's input as a player would, and checks them in the frame.
// Run by path: `bun test ./tests/curved-roads.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 3);
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;
/** middle of a dry stretch of land */
let origin: Point2;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [GamePlugin],
    });
    rules = rulesOf(app.world);
    restDrawing(app.world);
    // These check the tools themselves; planning, paying and waiting are in economy.node.ts.
    rules.resource(Intake).sandbox = true;
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    startInSummer(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234, lakeCoverage: 0, riverWidth: 0 });
    origin = dryLand(50);
    const camera = app.world.resource(RtsCamera);
    camera.focusX = camera.shownX = origin[0];
    camera.focusZ = camera.shownZ = origin[1];
    camera.distance = camera.shownDistance = 130;
    camera.yaw = camera.shownYaw = 0;
    step(10);
});
afterAll(() => app?.dispose());

/** The middle of a square of dry land reaching `half` m each way. */
function dryLand(half: number): Point2 {
    const map = rules.resource(Terrain).map!;
    const limit = map.settings.size / 2 - half;
    for (let x = -limit; x <= limit; x += 10)
        for (let z = -limit; z <= limit; z += 10) {
            let dry = true;
            for (let u = -half; dry && u <= half; u += 4)
                for (let v = -half; dry && v <= half; v += 4) dry = heightAt(map, x + u, z + v) > 0.4;
            if (dry) return [x, z];
        }
    throw new Error("no dry land on this map");
}

function step(frames = 1) {
    for (let i = 0; i < frames; i++) app.world.step(1 / 60);
}

async function frame(name: string) {
    step(4);
    const image = await takePicture(app.world, { width: WIDTH, height: HEIGHT }, name);
    return image;
}

/** Where a point, in meters from the origin, is on screen. */
function screenOf(x: number, z: number): [number, number] {
    const map = rules.resource(Terrain).map!;
    const at: Point2 = [origin[0] + x, origin[1] + z];
    const s = projectToScreen(app.world, app.world.resource(RtsCamera).camera, [at[0], heightAt(map, ...at), at[1]]);
    expect(s).not.toBeNull();
    return s!;
}

function hover(x: number, z: number) {
    const [sx, sy] = screenOf(x, z);
    pointerMove(app.world, { x: sx, y: sy, hover: true });
    step();
}

async function click(x: number, z: number) {
    hover(x, z);
    pressButton(app.world, "left");
    step();
    releaseButton(app.world, "left");
    step();
    await Bun.sleep(400); // keep clicks apart from the double-click window
}

function key(code: string) {
    pressKey(app.world, code);
    step();
    releaseKey(app.world, code);
    step();
}

/** How much greener than red and blue the ground is at a point: high on grass, near 0 on asphalt. */
function greenness({ rgba }: { rgba: Uint8ClampedArray }, x: number, z: number): number {
    const [sx, sy] = screenOf(x, z).map(Math.round) as Point2;
    const i = (sy * WIDTH + sx) * 4;
    return rgba[i + 1]! - (rgba[i]! + rgba[i + 2]!) / 2;
}

test("C cycles the shapes; curved takes a bend and an end, and smooth flows on from it", async () => {
    const world = app.world;
    const roads = world.resource(RoadDraft);
    const { graph } = rules.resource(Roads);
    setTool(world, "asphalt-road");
    expect(roads.shape).toBe("straight");
    key("KeyC");
    expect(roads.shape).toBe("curved");

    await click(-40, 20);
    await click(-40, -25);
    // The bend is not a point of the road.
    expect(roads.draft).toHaveLength(1);
    expect(roads.bend).not.toBeNull();
    // Doubling back on it is too tight: refused, and the bend stays.
    await click(-37, 18);
    expect(roads.message).toBe("That curve is too tight");
    expect(roads.draft).toHaveLength(1);
    // Backspace takes back the bend alone.
    key("Backspace");
    expect(roads.bend).toBeNull();
    expect(roads.draft).toHaveLength(1);

    await click(-40, -25);
    hover(5, -25);
    await frame("curve-draft");
    await click(5, -25);
    expect(roads.draft).toHaveLength(2);
    expect(roads.bend).toBeNull();
    expect(roads.draft[1]!.direction![0]).toBeCloseTo(1, 1);

    key("KeyC");
    expect(roads.shape).toBe("smooth");
    await click(30, 0);
    expect(roads.draft).toHaveLength(3);
    key("Enter");
    expect(roads.message).toBe("");
    expect(graph.roads.size).toBe(1);

    pointerMove(world, { x: 0, y: 0, hover: false });
    const shot = await frame("curve-built");
    const grass = greenness(shot, -20, 15);
    // Halfway round each curve is road; halfway along the straight lines between the clicks is grass.
    // The first curve's middle: ¼ start + ½ bend + ¼ end. The second is a quarter circle about (5, 0).
    const quarter = 25 * Math.SQRT1_2;
    for (const [x, z] of [[-28.75, -13.75], [5 + quarter, -quarter]] as const) {
        expect(greenness(shot, x, z)).toBeLessThan(grass / 3);
        expect(graph.edgeAt(origin[0] + x, origin[1] + z)).not.toBeNull();
    }
    expect(greenness(shot, -17.5, -2.5)).toBeGreaterThan(grass / 2);

    // Starting again from the road's end flows on from it.
    await click(30, 0);
    await click(10, 25);
    expect(roads.draft).toHaveLength(2);
    expect(roads.draft[1]!.path.length).toBeGreaterThan(5);
    expect(roads.draft[1]!.direction![0]).toBeLessThan(-0.8);
    key("Escape");
    expect(roads.draft).toHaveLength(0);
    key("Escape");
    expect(world.resource(Build).tool).toBeNull();

    // The curve is selected and outlined as one road.
    await click(-28.75, -13.75);
    expect(picked(world, "road")).toBe([...graph.roads.keys()][0]!);
    await frame("curve-selected");
});

test("a double-click in curved mode ends the road there, straight", async () => {
    const world = app.world;
    const roads = world.resource(RoadDraft);
    const { graph } = rules.resource(Roads);
    setTool(world, "dirt-path");
    roads.shape = "curved";
    await click(-30, 35);
    hover(20, 38);
    for (let i = 0; i < 2; i++) {
        pressButton(world, "left");
        step();
        releaseButton(world, "left");
        step();
    }
    expect(roads.draft).toHaveLength(0);
    expect(graph.roads.size).toBe(2);
    expect([...graph.roads.values()][1]!.points).toHaveLength(2);
    setTool(world, null);
});
