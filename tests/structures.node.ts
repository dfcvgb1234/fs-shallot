import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { pointerMove, pointerWheel, pressButton, pressKey, releaseButton, releaseKey } from "@dylanebert/shallot/input";
import { attachTexture, captureTexture } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Build, select, setTool, vehicleAt } from "../src/build";
import { addCorner, Fields, finishField, setCrop } from "../src/fields";
import type { Point2 } from "../src/fields/geometry";
import { advanceHarvest, Harvest, harvestStatus, startHarvest } from "../src/fields/harvest";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { closestOnPolygon, crossesWater, deleteRoad, ROAD_TYPE_LIST, ROAD_TYPES, type RoadType, Roads } from "../src/roads";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, placementProblem, Structures, VehicleBarn } from "../src/structures";
import { DEFAULT_SETTINGS, heightAt, PRESETS, regenerate, Terrain } from "../src/terrain";
import { CombineHarvester, GrainTruck, RowCropTractor, UtilityTractor, type Vehicle, Vehicles } from "../src/vehicles";
import { startInSummer } from "./dates";
import { vehicleView } from "../src/view/vehicles";
import { projectToScreen } from "../src/view/screen";

// Builds through the build menu's input as a player would: places a barn with clicks, buys a vehicle for
// each bay, draws every road type, and sends the combine along a road to harvest a field.
// Run by path: `bun test ./tests/structures.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 3);
const WIDTH = 480;
const HEIGHT = 270;
let app: Awaited<ReturnType<typeof openGpuApp>>;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureStructures",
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
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    look(0, 0, 140);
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

function screenOf(x: number, z: number): [number, number] {
    const map = app.world.resource(Terrain).map!;
    const s = projectToScreen(app.world, app.world.resource(RtsCamera).camera, [x, Math.max(heightAt(map, x, z), 0), z]);
    expect(s).not.toBeNull();
    return s!;
}

/** Move the pointer over a ground point, and click there unless `hover`. */
async function clickGround(x: number, z: number, hover = false) {
    const [sx, sy] = screenOf(x, z);
    pointerMove(app.world, { x: sx, y: sy, hover: true });
    step();
    if (hover) return;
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

function meanColor(rgba: Uint8ClampedArray, x0: number, y0: number, radius: number) {
    const sum = [0, 0, 0];
    let n = 0;
    for (let y = Math.round(y0) - radius; y <= Math.round(y0) + radius; y++)
        for (let x = Math.round(x0) - radius; x <= Math.round(x0) + radius; x++) {
            const i = (y * WIDTH + x) * 4;
            sum[0] += rgba[i]!;
            sum[1] += rgba[i + 1]!;
            sum[2] += rgba[i + 2]!;
            n++;
        }
    return sum.map((v) => Math.round(v / n));
}

let barn: VehicleBarn;
/** the field's corners, found on dry land east of the barn (see `layout`) */
let FIELD: Point2[] = [];

/**
 * A layout on this seed's land: a barn spot facing +x, and a 50 m square field 90–150 m east of it, with dry
 * ground all the way between, so a straight road joins them.
 */
function layout(): { spot: Point2; field: Point2[] } {
    const world = app.world;
    const map = world.resource(Terrain).map!;
    const dry = (x: number, z: number) => heightAt(map, x, z) > 0.4;
    const probe = new VehicleBarn();
    probe.heading = Math.PI / 2;
    for (let x = -150; x <= 60; x += 5)
        for (let z = -150; z <= 150; z += 5) {
            probe.position = [x, z];
            if (placementProblem(world, probe)) continue;
            for (let gap = 70; gap <= 130; gap += 10) {
                const x0 = x + probe.depth / 2 + gap;
                const square: Point2[] = [
                    [x0, z - 25],
                    [x0 + 50, z - 25],
                    [x0 + 50, z + 25],
                    [x0, z + 25],
                ];
                let ok = x0 + 50 < map.settings.size / 2 - 10;
                for (let u = 0; ok && u <= 50; u += 5) for (let v = -25; ok && v <= 25; v += 5) ok = dry(x0 + u, z + v);
                for (let u = x; ok && u <= x0; u += 2) for (const v of [-30, -24, -18, -12, -6, 0, 6, 12]) ok = dry(u, z + v);
                if (ok) return { spot: [x, z], field: square };
            }
        }
    throw new Error("no layout on this map");
}

test("B opens the barn tool; R turns the ghost; a click places the barn", async () => {
    const world = app.world;
    // A spot the barn fits, west of the field, facing it (heading π/2 faces +x).
    const found = layout();
    const spot: Point2 | null = found.spot;
    FIELD = found.field;
    console.info("barn at", spot, "field from", FIELD[0]);
    look(spot![0], spot![1], 90);

    key("KeyB");
    const state = world.resource(Structures);
    expect(world.resource(Build).tool).toBe("vehicle-barn");
    expect(state.ghost).not.toBeNull();
    for (let i = 0; i < 6; i++) key("KeyR"); // 6 × 15° = facing +x
    expect(state.heading).toBeCloseTo(Math.PI / 2);
    // Ctrl+wheel turns it freely, and back, without zooming.
    const { distance } = world.resource(RtsCamera);
    pressKey(world, "ControlLeft");
    for (const [delta, heading] of [[-100, Math.PI / 2 + Math.PI / 36], [100, Math.PI / 2]] as const) {
        pointerWheel(world, delta);
        step(20);
        expect(state.ghost!.heading).toBeCloseTo(heading);
    }
    releaseKey(world, "ControlLeft");
    expect(world.resource(RtsCamera).distance).toBe(distance);
    // The ghost follows the cursor and turns red over water.
    const map = world.resource(Terrain).map!;
    let water: Point2 | null = null;
    for (let x = -1500; x <= 1500 && !water; x += 10)
        for (let z = -1500; z <= 1500 && !water; z += 10) if (heightAt(map, x, z) < -1.5) water = [x, z];
    expect(water).not.toBeNull();
    look(water![0], water![1], 90);
    await clickGround(water![0], water![1], true);
    expect(state.problem).not.toBe("");
    expect(state.ghost!.ghost!.valid).toBe(false);
    look(spot![0], spot![1], 90);
    await clickGround(spot![0], spot![1], true);
    expect(state.problem).toBe("");
    expect(state.ghost!.ghost!.valid).toBe(true);
    await frame("barn-ghost");
    await clickGround(spot![0], spot![1]);
    expect(world.resource(Build).tool).toBeNull();
    expect(state.ghost).toBeNull();
    expect(state.list).toHaveLength(1);
    barn = state.list[0] as VehicleBarn;
    expect(barn).toBeInstanceOf(VehicleBarn);
    expect(Math.hypot(barn.position[0] - spot![0], barn.position[1] - spot![1])).toBeLessThan(1.5);
    expect(state.selected).toBe(barn.id);
});

/** A different vehicle that drives for each of the four bays. */
const MODELS = [CombineHarvester, UtilityTractor, GrainTruck, RowCropTractor];

test("buying fills the bays, a different vehicle in each, until the barn is full", async () => {
    const world = app.world;
    for (const Model of MODELS) expect(buyVehicle(world, barn, Model)).not.toBeNull();
    expect(barn.freeBay()).toBe(-1);
    expect(buyVehicle(world, barn, MODELS[0]!)).toBeNull();
    const vehicles = world.resource(Vehicles).list;
    expect(vehicles).toHaveLength(4);
    for (const [i, vehicle] of barn.bays.entries()) {
        expect(vehicle).not.toBeNull();
        const { at } = barn.bayPose(i);
        expect(Math.hypot(vehicle!.position[0] - at[0], vehicle!.position[1] - at[1])).toBeLessThan(1e-6);
        expect(vehicleView(world, vehicle!).entities.length).toBeGreaterThan(0);
        expect(barn.contains(vehicle!.position[0], vehicle!.position[1])).toBe(true);
    }
    // Every vehicle stands on the barn floor, not under it.
    step(2);
    for (const vehicle of vehicles) expect(vehicle.groundPose(world).translation[1]).toBeGreaterThanOrEqual(barn.floor - 1e-6);
    const front: Point2 = barn.toWorld(0, barn.depth / 2 + 20);
    const camera = world.resource(RtsCamera);
    camera.yaw = camera.shownYaw = barn.heading;
    look(front[0], front[1], 45);
    await frame("barn-bays");
    camera.yaw = camera.shownYaw = Math.PI / 4;
});

test("clicking a vehicle selects it, in its bay and out in the open, but not through the barn", async () => {
    const world = app.world;
    const vehicles = world.resource(Vehicles);
    const structures = world.resource(Structures);
    const camera = world.resource(RtsCamera);
    /** Click the middle of a vehicle's body, wherever it shows on screen. */
    const clickVehicle = async (vehicle: Vehicle) => {
        const [x, y, z] = vehicle.groundPose(world).translation;
        const [sx, sy] = projectToScreen(world, camera.camera, [x, y + vehicle.height / 2, z])!;
        pointerMove(world, { x: sx, y: sy, hover: true });
        step();
        pressButton(world, "left");
        step();
        releaseButton(world, "left");
        step();
    };
    const truck = barn.bays[2]!;
    // Out in the open, in front of the barn.
    const front = barn.toWorld(0, barn.depth / 2 + 15);
    truck.place(front, barn.heading);
    camera.yaw = camera.shownYaw = barn.heading;
    look(front[0], front[1], 45);
    await clickVehicle(truck);
    expect(vehicles.hovered).toBe(truck.id);
    expect(vehicles.selected).toBe(truck.id);
    expect(structures.selected).toBe(0);
    await frame("vehicle-selected");
    key("Escape");
    expect(vehicles.selected).toBe(0);

    // Back in its bay, seen through the open front.
    const { at, heading } = barn.bayPose(2);
    truck.place(at, heading);
    look(at[0], at[1], camera.minDistance);
    const nose = barn.toWorld(-barn.width / 2 + 2.5 * barn.bayWidth, truck.length / 2);
    const [nx, ny] = projectToScreen(world, camera.camera, [nose[0], barn.floor + 1, nose[1]])!;
    expect(vehicleAt(world, nx, ny)).toBe(truck);

    // From behind, the barn hides it.
    camera.yaw = camera.shownYaw = barn.heading + Math.PI;
    look(at[0], at[1], 45);
    await clickVehicle(truck);
    expect(vehicles.selected).toBe(0);

    // Selecting anything else lets go of the vehicle.
    select(world, { kind: "vehicle", id: truck.id });
    expect(vehicles.selected).toBe(truck.id);
    select(world, { kind: "structure", id: barn.id });
    expect(vehicles.selected).toBe(0);
    select(world, null);
    camera.yaw = camera.shownYaw = Math.PI / 4;
});

test("G cycles the road tools; clicked points build roads that join and show on the terrain", async () => {
    const world = app.world;
    const roads = world.resource(Roads);
    const graph = roads.graph;
    // An asphalt road from in front of the barn to the field, drawn with clicks and closed with Enter.
    const apron = barn.apron(0, 11.4);
    const start: Point2 = [apron[0] + 6, apron[1]];
    const end: Point2 = [FIELD[0]![0] - 8, apron[1]];
    const middle: Point2 = [(start[0] + end[0]) / 2, apron[1] + 5];
    look(middle[0], middle[1], 140);
    for (let i = 0; i < ROAD_TYPE_LIST.indexOf("asphalt-road") + 1; i++) key("KeyG");
    expect(world.resource(Build).tool).toBe("asphalt-road");
    for (const p of [start, middle, end]) await clickGround(p[0], p[1]);
    expect(roads.draft).toHaveLength(3);
    key("Enter");
    expect(roads.draft).toHaveLength(0);
    expect(graph.roads.size).toBe(1);
    const main = [...graph.roads.values()][0]!;
    expect(main.type).toBe("asphalt-road");

    // The other three types as stubs off the main road; each starts on it, so it joins with a junction.
    const stubs: Point2[] = [];
    for (const [i, type] of (["dirt-path", "dirt-road", "asphalt-path"] as const).entries()) {
        setTool(world, type);
        // Halfway along the first leg, the bend, and halfway along the second leg.
        const lerp = (a: Point2, b: Point2, t: number): Point2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const from = [lerp(start, middle, 0.5), middle, lerp(middle, end, 0.5)][i]!;
        // A stub off to the side, on dry ground all the way.
        const map = world.resource(Terrain).map!;
        const dryLine = (a: Point2, b: Point2) => {
            for (let k = 0; k <= 30; k++)
                if (heightAt(map, a[0] + ((b[0] - a[0]) * k) / 30, a[1] + ((b[1] - a[1]) * k) / 30) < 0.4) return false;
            return true;
        };
        const to = ([[4, -22], [4, 22], [-4, -16], [-4, 16]] as const)
            .map(([dx, dz]): Point2 => [from[0] + dx, from[1] + dz])
            .find((p) => dryLine(from, p))!;
        expect(to).toBeDefined();
        await clickGround(from[0], from[1]);
        await clickGround(to[0], to[1]);
        key("Enter");
        expect(roads.message).toBe("");
        stubs.push([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]);
    }
    key("Escape");
    expect(world.resource(Build).tool).toBeNull();
    expect(graph.roads.size).toBe(4);
    // Each stub starts on the main road, at a junction shared with it.
    for (const road of graph.roads.values()) {
        if (road.id === main.id) continue;
        const [x, z] = road.points[0]!;
        const node = [...graph.nodes.values()].find((n) => n.x === x && n.z === z)!;
        const roadsHere = new Set(graph.edgesAt(node.id).map((e) => e.road));
        expect(roadsHere.has(main.id)).toBe(true);
        expect(graph.edgesAt(node.id).length).toBeGreaterThanOrEqual(3);
    }

    pointerMove(app.world, { x: 0, y: 0, hover: false }); // no hover highlight in the frame
    look(middle[0], middle[1] - 12, 75);
    const shot = await frame("roads");
    const colors = new Map<RoadType, number[]>();
    for (const [i, type] of (["dirt-path", "dirt-road", "asphalt-path"] as const).entries())
        colors.set(type, meanColor(shot.rgba, ...screenOf(...stubs[i]!), 1));
    colors.set("asphalt-road", meanColor(shot.rgba, ...screenOf(...middle), 1));
    const grass = meanColor(shot.rgba, ...screenOf(middle[0], middle[1] + 25), 2);
    console.info("road colors", Object.fromEntries(colors), "grass", grass);
    for (const [type, c] of colors) {
        // Not grass: grass is much greener than red and blue.
        expect(c[1]! - (c[0]! + c[2]!) / 2).toBeLessThan(grass[1]! - (grass[0]! + grass[2]!) / 2 - 8);
        // Asphalt is grey (red ≈ blue); dirt is brown (red well above blue).
        if (ROAD_TYPES[type].surface === "asphalt") expect(Math.abs(c[0]! - c[2]!)).toBeLessThan(14);
        else expect(c[0]! - c[2]!).toBeGreaterThan(14);
    }

    // Clicking a road selects it; Delete removes it.
    const stub = [...graph.roads.values()].find((r) => r.type === "dirt-road")!;
    await clickGround(...stubs[1]!);
    expect(roads.selected).toBe(stub.id);
    expect(world.resource(Structures).selected).toBe(0);
    key("Delete");
    expect(graph.roads.has(stub.id)).toBe(false);
});

test("the combine drives from its bay along the road, harvests the field and parks again", async () => {
    const world = app.world;
    setTool(world, "field");
    for (const [x, z] of FIELD) addCorner(world, x, z);
    const field = finishField(world)!;
    expect(field).not.toBeNull();
    setCrop(world, field.id, "wheat");
    step(2);
    expect(startHarvest(world, field.id)).toBe(true);
    const job = world.resource(Harvest).jobs.find((j) => j.field === field.id)!;
    const combine = job.vehicle;
    expect(barn.bays).toContain(combine);
    const graph = world.resource(Roads).graph;

    // On the way out it keeps to the road, apart from getting onto it near the barn and off it at the field.
    const apron = barn.apron(barn.bays.indexOf(combine), combine.length);
    const entry = combine.path[job.workFrom - 1]!;
    let onRoad = 0;
    let between = 0;
    let seconds = 0;
    while (harvestStatus(world, field.id).state === "travelling" && seconds < 600) {
        advanceHarvest(world, 0.5);
        seconds += 0.5;
        const [x, z] = combine.position;
        if (Math.hypot(x - apron[0], z - apron[1]) < 20 || Math.hypot(x - entry.x, z - entry.z) < 20) continue;
        between++;
        if (graph.surfaceDistance(x, z) < 0.5) onRoad++;
    }
    console.info("trip out", seconds, "s,", onRoad, "of", between, "samples between barn and field on the road");
    expect(harvestStatus(world, field.id).state).toBe("harvesting");
    expect(between).toBeGreaterThan(4);
    expect(onRoad / between).toBeGreaterThan(0.9);
    // Nothing is cut on the way there.
    expect(job.worked).toBeLessThan(1);

    look(combine.position[0], combine.position[1], 60);
    await frame("harvest-from-barn");

    while (harvestStatus(world, field.id).state !== "done" && seconds < 3000) {
        advanceHarvest(world, 1);
        seconds += 1;
    }
    console.info("whole job", seconds, "s");
    expect(harvestStatus(world, field.id).state).toBe("done");
    const bay = barn.bayPose(barn.bays.indexOf(combine));
    expect(Math.hypot(combine.position[0] - bay.at[0], combine.position[1] - bay.at[1])).toBeLessThan(0.01);
    expect(combine.task).toBeNull();
    expect(world.resource(Fields).list).toHaveLength(1);
});

test("with a road that goes round, the combine still keeps to it, there and back, and enters where it comes close", async () => {
    const world = app.world;
    const roads = world.resource(Roads);
    const graph = roads.graph;
    for (const id of [...graph.roads.keys()]) deleteRoad(world, id);
    const field = world.resource(Fields).list[0]!;
    setCrop(world, field.id, null);
    setCrop(world, field.id, "wheat");
    step(2);

    // Like a road that leaves the barn sideways, turns, and runs down the side of the field: much longer
    // than the straight line, and slower too, so the quickest way would cut across the grass.
    const combine = barn.bays[0]!;
    const apron = barn.apron(0, combine.length);
    const [, zb] = apron;
    const map = world.resource(Terrain).map!;
    const x0 = FIELD[0]![0];
    const [lowZ, highZ] = [FIELD[0]![1], FIELD[2]![1]];
    const L = (side: number, end: number): Point2[] => [
        [apron[0] + 6, zb],
        [apron[0] + 6, side],
        [x0 - 8, side],
        [x0 - 8, end],
    ];
    const dryRoad = (c: Point2[]) => c.every((p, i) => i === 0 || !crossesWater(map, c[i - 1]!, p));
    // Out past one side of the field, across, and 15 m down its edge: the first such road that stays dry.
    const sides = [
        ...Array.from({ length: 30 }, (_, k) => [lowZ - 6 + k, lowZ + 15] as const),
        ...Array.from({ length: 30 }, (_, k) => [highZ + 6 - k, highZ - 15] as const),
    ].filter(([side]) => Math.abs(side - zb) >= 12);
    const found = sides.map(([side, end]) => L(side, end)).find(dryRoad);
    const corners = found ?? [];
    expect(corners).toHaveLength(4);
    const legZ = corners[1]![1];
    setTool(world, "dirt-road");
    look((apron[0] + x0) / 2, legZ - 10, 110);
    for (const p of corners.slice(0, 3)) await clickGround(p[0], p[1]);
    // The draft shows the road's full width through the cursor.
    await clickGround(corners[3]![0], corners[3]![1], true);
    const draft = await frame("road-outline");
    // The brightest pixel near the road's edge, halfway along the long leg: the white outline.
    const [ex, ey] = screenOf((corners[1]![0] + corners[2]![0]) / 2, legZ - 3);
    let brightest = 0;
    for (let y = Math.round(ey) - 2; y <= Math.round(ey) + 2; y++)
        for (let x = Math.round(ex) - 2; x <= Math.round(ex) + 2; x++) {
            const i = (y * WIDTH + x) * 4;
            brightest = Math.max(brightest, Math.min(draft.rgba[i]!, draft.rgba[i + 1]!, draft.rgba[i + 2]!));
        }
    console.info("draft outline brightness", brightest);
    expect(brightest).toBeGreaterThan(170);
    expect(world.resource(Roads).draft).toHaveLength(3);
    await clickGround(corners[3]![0], corners[3]![1]);
    expect(world.resource(Roads).draft).toHaveLength(4);
    key("Enter");
    key("Escape");
    expect(graph.roads.size).toBe(1);
    const road = [...graph.roads.values()][0]!;
    expect(road.type).toBe("dirt-road");

    expect(startHarvest(world, field.id)).toBe(true);
    const job = world.resource(Harvest).jobs.find((j) => j.field === field.id)!;
    expect(job.vehicle === combine).toBe(true);
    // It goes in where the road first comes close to the field: right beside the road.
    const entry = combine.path[job.workFrom - 1]!;
    expect(graph.surfaceDistance(entry.x, entry.z)).toBeLessThan(ROAD_TYPES["dirt-road"].width + 3);
    // That is at the corner of the road, or the field's corner if the field starts further along.
    expect(Math.abs(entry.x - x0)).toBeLessThan(1);
    expect(Math.abs(entry.z - Math.min(Math.max(legZ, lowZ), highZ))).toBeLessThan(1);

    // Count the drive between barn and field: not the bay manoeuvres, nor the last few meters into the field.
    const away = (x: number, z: number) =>
        !barn.contains(x, z, 2) &&
        Math.hypot(x - apron[0], z - apron[1]) > 8 &&
        closestOnPolygon(x, z, FIELD).distance > 10;
    const samples = { travelling: [0, 0], returning: [0, 0] };
    let seconds = 0;
    while (harvestStatus(world, field.id).state !== "done" && seconds < 3000) {
        advanceHarvest(world, 0.5);
        seconds += 0.5;
        const state = harvestStatus(world, field.id).state;
        if (state !== "travelling" && state !== "returning") continue;
        const [x, z] = combine.position;
        if (!away(x, z)) continue;
        samples[state][1]++;
        if (graph.surfaceDistance(x, z) < 0.5) samples[state][0]++;
        if (state === "travelling" && samples.travelling[1] === 10) {
            look(x, z, 70);
            await frame("round-road");
        }
    }
    console.info("on the road: out", samples.travelling, "back", samples.returning, "whole job", seconds, "s");
    expect(harvestStatus(world, field.id).state).toBe("done");
    for (const [on, all] of Object.values(samples)) {
        expect(all).toBeGreaterThan(10);
        expect(on / all).toBeGreaterThan(0.9);
    }
    const bay = barn.bayPose(0);
    expect(Math.hypot(combine.position[0] - bay.at[0], combine.position[1] - bay.at[1])).toBeLessThan(0.01);
});
