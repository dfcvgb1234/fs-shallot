import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport, type World } from "@dylanebert/shallot";
import { pointerMove, pressButton, releaseButton } from "@dylanebert/shallot/input";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { leavePlanning, setTool } from "../src/build";
import { Clock, MONTH } from "../src/economy/clock";
import { Money } from "../src/economy/money";
import { bridgePrice } from "../src/economy/prices";
import type { Point2 } from "../src/fields/geometry";
import { GamePlugin } from "../src/game";
import { confirmPlan, lineLength, planCost, planJobs, Planning, undoPlan } from "../src/planning";
import { deckHeight, deleteRoad, type Road, route, Roads, splitAtWater } from "../src/roads";
import { RtsCamera, snapPose } from "../src/rts-camera";
import { DEFAULT_SETTINGS, heightAt, PRESETS, regenerate, Terrain } from "../src/terrain";
import { addVehicle, GrainTruck, removeVehicle } from "../src/vehicles";
import { standingHeight } from "../src/vehicles/vehicle";
import { startInSummer } from "../src/sim/dates";
import { Bridges } from "../src/roads/bridge-view";
import { projectToScreen } from "../src/view/screen";
import { restDrawing, takePicture } from "./picture";
import { draftPieces, finishRoad, RoadDraft } from "../src/roads/draft";
import { rulesOf } from "../src/protocol/local";

// The player draws a road over a river, pays for the bridge, waits for it and drives over it, in the full game.
// Run by path: `bun test ./tests/bridges.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 3);
const [WIDTH, HEIGHT] = [960, 540];
let app: Awaited<ReturnType<typeof openGpuApp>>;
/** The world the rules are in; `app.world` is what is drawn. */
let rules: World;
/** two points with a river between them, about 120 m apart, and the middle */
let west: Point2;
let east: Point2;
let middle: Point2;

beforeAll(async () => {
    app = await openGpuApp({ plugins: [GamePlugin] });
    rules = rulesOf(app.world);
    restDrawing(app.world);
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    rules.resource(Clock).paused = true;
    startInSummer(rules);
    regenerate(rules, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    app.world.step(1 / 60);
    [west, east] = overRiver();
    middle = [(west[0] + east[0]) / 2, west[1]];
    look(middle, 170, 0);
});
afterAll(() => app?.dispose());

/** The first place where a road running east takes one bridge, with room for a truck on either side. */
function overRiver(): [Point2, Point2] {
    const map = rules.resource(Terrain).map!;
    for (let z = -1500; z <= 1500; z += 25)
        for (let x = -1500; x <= 1500; x += 25) {
            const [a, b]: Point2[] = [[x, z], [x + 120, z]];
            // A river, not the end of a pond.
            const wet = (off: number) => [20, 40, 60, 80, 100].some((dx) => heightAt(map, x + dx, z + off) < 0);
            if (![-90, -45, 0, 45, 90].every(wet)) continue;
            const { pieces } = splitAtWater(map, [a!, b!], new Set());
            if (pieces.length === 3 && pieces[1]!.bridge && pieces.every(({ points }) => lineLength(points) > 25)) return [a!, b!];
        }
    throw new Error("no river to cross on this map");
}

function step(frames = 1) {
    for (let i = 0; i < frames; i++) app.world.step(1 / 60);
}

function look([x, z]: Point2, distance: number, yaw: number) {
    Object.assign(app.world.resource(RtsCamera), { focusX: x, focusZ: z, distance, yaw });
    snapPose(app.world);
    step(3);
}

/** Capture what is on screen. It is only drawn for this: hundreds of frames of waiting would take minutes in software. */
async function frame(name: string) {
    if (!process.env.SHALLOT_CAPTURE_DIR) return;
    step(4);
    await takePicture(app.world, { width: WIDTH, height: HEIGHT }, name);
}

function hover([x, z]: Point2) {
    const { world } = app;
    const at = projectToScreen(world, world.resource(RtsCamera).camera, [x, heightAt(rules.resource(Terrain).map!, x, z), z]);
    expect(at).not.toBeNull();
    pointerMove(world, { x: at![0], y: at![1], hover: true });
    step(2);
}

function click(point: Point2) {
    hover(point);
    pressButton(app.world, "left");
    step();
    releaseButton(app.world, "left");
    step();
}

/** Let game time pass, half a minute of it a frame. */
function pass(months: number, until: () => boolean): void {
    const clock = rules.resource(Clock);
    const end = clock.elapsed + months * MONTH;
    clock.paused = false;
    while (clock.elapsed < end - 1e-6 && !until()) {
        clock.skip = Math.min(30, end - clock.elapsed);
        app.world.step(1 / 60);
    }
    clock.paused = true;
}

const graph = () => rules.resource(Roads).graph;
const bridge = () => [...graph().roads.values()].find((road) => road.bridge) as Road & { bridge: NonNullable<Road["bridge"]> };

/** Draw the road over the river, up to the click that sets its end. */
function draw() {
    setTool(app.world, "asphalt-road");
    click(west);
    hover(east);
}

test("a road drawn over a river is planned with a bridge in it, and is undone as one", async () => {
    const { world } = app;
    draw();
    expect(draftPieces(world).map((p) => p.bridge !== null)).toEqual([false, true, false]);
    await frame("bridge-draft");
    click(east);
    expect(world.resource(RoadDraft).message).toBe("");
    finishRoad(world);
    const jobs = planJobs(rules);
    expect(jobs.map((j) => j.label)).toEqual(["Asphalt road", "Bridge (asphalt road)", "Asphalt road"]);
    expect(jobs[1]!.price.cost).toBeGreaterThan(planCost(rules) * 0.8);
    expect(graph().roads.size).toBe(0);
    setTool(world, null);
    await frame("bridge-planned");
    undoPlan(rules);
    expect(planJobs(rules)).toHaveLength(0);
});

test("its bridge is paid for, and takes long after the road on both sides is done", async () => {
    const { world } = app;
    const had = rules.resource(Money).balance;
    draw();
    click(east);
    finishRoad(world);
    setTool(world, null);
    const work = planJobs(rules)[1]!.work;
    if (work.kind !== "road") throw new Error("not a road");
    const price = bridgePrice("asphalt-road", lineLength(work.points));
    expect(planJobs(rules)[1]!.price).toEqual(price);
    const cost = planCost(rules);
    expect(confirmPlan(rules)).toBe(true);
    leavePlanning(world);
    expect(rules.resource(Money).balance).toBe(had - cost);

    const clock = rules.resource(Clock);
    const start = clock.elapsed;
    const projects = () => rules.resource(Planning).projects;
    pass(12, () => projects().length === 1);
    expect((clock.elapsed - start) / MONTH).toBeLessThan(1.1);
    expect(graph().roads.size).toBe(2);
    expect(bridge()).toBeUndefined();
    await frame("bridge-under-way");
    pass(12, () => projects().length === 0);
    expect((clock.elapsed - start) / MONTH).toBeCloseTo(price.months, 1);
    expect(bridge().points).toEqual(work.points);
    // All three hang together.
    expect([...graph().nodes.keys()].map((id) => graph().edgesAt(id).length).sort()).toEqual([1, 1, 2, 2]);
});

test("a truck crosses it on its deck, and it can be taken down", async () => {
    const { world } = app;
    const { points, bridge: deck, id } = bridge();
    const [a, b] = [points[0]!, points.at(-1)!];
    const length = lineLength(points);
    const map = rules.resource(Terrain).map!;
    expect(heightAt(map, ...middleOf(a, b))).toBeLessThan(0);
    const truck = new GrainTruck();
    truck.place(west);
    addVehicle(rules, truck);
    truck.drive(route(graph(), west, east, truck.topSpeed, { preferRoads: true }));
    let over = 0;
    for (let i = 0; i < 900 && truck.moving; i++) {
        truck.advance(0.1);
        const t = ((truck.position[0] - a[0]) * (b[0] - a[0]) + (truck.position[1] - a[1]) * (b[1] - a[1])) / length ** 2;
        if (t < 0.02 || t > 0.98) continue;
        expect(standingHeight(rules, ...truck.position)).toBeCloseTo(Math.max(heightAt(map, ...truck.position), deckHeight(deck, t)), 1);
        over++;
    }
    expect(truck.moving).toBe(false);
    expect(over).toBeGreaterThan(5);
    truck.place(middleOf(a, b));
    look(middle, 75, 0.9);
    await frame("bridge-built");
    removeVehicle(rules, truck);

    expect(world.resource(Bridges).size).toBe(1);
    deleteRoad(rules, id);
    step(2);
    expect(world.resource(Bridges).size).toBe(0);
    expect(graph().roads.size).toBe(2);
});

const middleOf = (a: Point2, b: Point2): Point2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
