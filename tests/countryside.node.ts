import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { resizeViewport } from "@dylanebert/shallot";
import { attachTexture, captureTexture, detachView } from "@dylanebert/shallot/rendering";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { openGpuApp } from "@dylanebert/shallot/testing/gpu";
import { Countryside } from "../src/countryside";
import { Land } from "../src/countryside/land";
import { Dock } from "../src/dock";
import { Clock } from "../src/economy/clock";
import { setSellOrder } from "../src/economy/market";
import { Money } from "../src/economy/money";
import { Fields } from "../src/fields";
import { cellsInside, center, pointInPolygon, polygonArea } from "../src/fields/geometry";
import { GamePlugin } from "../src/game";
import { Intake } from "../src/planning/intake";
import { deckHeight, deleteRoad, type Road, route, Roads } from "../src/roads";
import { closestOnPolygon } from "../src/roads/graph";
import { RtsCamera } from "../src/rts-camera";
import { buyVehicle, deleteStructure, type Market, type Silo, Structures } from "../src/structures";
import { DEFAULT_SETTINGS, heightAt, PRESETS, regenerate, Terrain } from "../src/terrain";
import { FIELD_ID, Ground } from "../src/terrain/ground";
import { addVehicle, GrainTruck, removeVehicle } from "../src/vehicles";
import { standingHeight } from "../src/vehicles/vehicle";
import { withoutWeather } from "../src/weather";
import { placeBarnNear, placeNear } from "./structures-helpers";
import { poseVehicle } from "../src/view/vehicles";

// The roads, bridges and markets a map comes with, in the full game.
// Run by path: `bun test ./tests/countryside.node.ts`. SHALLOT_CAPTURE_DIR also writes PPM frames.
setDefaultTimeout(TIMEOUT.node * 3);
const [WIDTH, HEIGHT] = [960, 540];
let app: Awaited<ReturnType<typeof openGpuApp>>;

beforeAll(async () => {
    app = await openGpuApp({
        plugins: [
            {
                name: "CaptureCountryside",
                dependencies: [GamePlugin],
                initialize(world) {
                    attachTexture(world, world.resource(RtsCamera).camera, { width: WIDTH, height: HEIGHT });
                },
            },
        ],
    });
    resizeViewport(app.world, 0, WIDTH, HEIGHT, 1);
    app.world.resource(Intake).sandbox = true;
    app.world.resource(Countryside).enabled = true;
    app.world.resource(Clock).paused = true;
    withoutWeather(app.world);
    regenerate(app.world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234 });
    for (let i = 0; i < 3; i++) app.world.step(1 / 60);
});
afterAll(() => app?.dispose());

/** Set how large a picture is drawn: a small one while a check only waits for the game. */
function picture(width: number, height: number): void {
    const { camera } = app.world.resource(RtsCamera);
    detachView(app.world, camera);
    attachTexture(app.world, camera, { width, height });
    resizeViewport(app.world, 0, width, height, 1);
}

async function frame(name: string, [x, z]: readonly [number, number], distance: number, yaw: number) {
    const camera = app.world.resource(RtsCamera);
    Object.assign(camera, { focusX: x, shownX: x, focusZ: z, shownZ: z, distance, shownDistance: distance, yaw, shownYaw: yaw });
    for (let i = 0; i < 8; i++) app.world.step(0.05);
    const image = await captureTexture(app.world, camera.camera);
    const dir = process.env.SHALLOT_CAPTURE_DIR;
    if (dir) {
        const rgb = new Uint8Array(image.width * image.height * 3);
        for (let p = 0; p < image.width * image.height; p++) rgb.set(image.rgba.subarray(p * 4, p * 4 + 3), p * 3);
        await Bun.write(`${dir}/${name}.ppm`, new Blob([`P6\n${image.width} ${image.height}\n255\n`, rgb]));
    }
    return image;
}

const bridges = () => [...app.world.resource(Roads).graph.roads.values()].filter((road) => road.bridge);
const ends = ({ points }: Road) => [points[0]!, points.at(-1)!] as const;
const market = () => app.world.resource(Structures).list.find((s) => s.public) as Market;

test("the map comes with roads, bridges and markets that can't be removed", async () => {
    const { world } = app;
    const { graph } = world.resource(Roads);
    const markets = world.resource(Structures).list.filter((s) => s.kind === "market");
    expect(markets.length).toBeGreaterThanOrEqual(2);
    expect(bridges().length).toBeGreaterThan(5);
    const count = graph.roads.size;
    deleteRoad(world, [...graph.roads.keys()][0]!);
    expect(graph.roads.size).toBe(count);
    expect(deleteStructure(world, markets[0]!.id)).toBe(false);
    await frame("countryside-map", [0, 0], 3200, 0);
    const { position, heading } = market();
    await frame("countryside-market", position, 90, heading + Math.PI + 0.6);
    for (const [i, kind] of (["asphalt-road", "dirt-road"] as const).entries()) {
        const bridge = bridges().find((road) => road.type === kind)!;
        const [a, b] = ends(bridge);
        await frame(`countryside-bridge-${i}`, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], 75, Math.atan2(b[0] - a[0], b[1] - a[1]) + 1.1);
    }
});

test("a truck drives over a bridge on its deck", async () => {
    const { world } = app;
    const { map } = world.resource(Terrain);
    const bridge = bridges().find((road) => road.type === "asphalt-road")!;
    const [a, b] = ends(bridge);
    const [ux, uz] = [b[0] - a[0], b[1] - a[1]];
    const length = Math.hypot(ux, uz);
    const truck = new GrainTruck();
    truck.place([a[0] - (ux / length) * 12, a[1] - (uz / length) * 12]);
    addVehicle(world, truck);
    truck.drive(route(world.resource(Roads).graph, truck.position, [b[0] + (ux / length) * 12, b[1] + (uz / length) * 12], truck.topSpeed, { preferRoads: true }));
    let over = 0;
    let shot = false;
    for (let i = 0; i < 600 && truck.moving; i++) {
        truck.advance(0.1);
        const t = ((truck.position[0] - a[0]) * ux + (truck.position[1] - a[1]) * uz) / length ** 2;
        if (t < 0.02 || t > 0.98) continue;
        over++;
        expect(standingHeight(world, ...truck.position)).toBeCloseTo(Math.max(heightAt(map!, ...truck.position), deckHeight(bridge.bridge!, t)), 1);
        if (t > 0.45 && !shot) {
            shot = true;
            poseVehicle(world, truck);
            await frame("countryside-crossing", truck.position, 45, Math.atan2(ux, uz) + 1.3);
        }
    }
    expect(truck.moving).toBe(false);
    expect(over).toBeGreaterThan(5);
    // It has nowhere to go home to, so it must not get the next check's work.
    removeVehicle(world, truck);
});

test("a truck finds its way to a market that came with the map, and sells there", async () => {
    const { world } = app;
    const structures = world.resource(Structures);
    const site = world.resource(Countryside).layout!.markets[0]!;
    const shop = structures.list.find((s) => s.name === site.name) as Market;
    const barn = placeBarnNear(world, site.position, 90);
    const silo = placeNear(world, "silo", site.position, barn, 90) as Silo;
    expect(buyVehicle(world, barn, GrainTruck)).not.toBeNull();
    silo.grain = 20_000;
    const before = world.resource(Money).balance;
    setSellOrder(world, shop, "wheat", 10_000);
    const { wheat } = shop.trade;
    picture(WIDTH / 10, HEIGHT / 10);
    world.resource(Clock).paused = false;
    const clock = world.resource(Clock);
    for (let i = 0; i < 80 && (wheat.order || wheat.unpaid || shop.heap); i++) {
        // As the console's skip: ten seconds a frame.
        clock.ahead = 10;
        world.step(1 / 60);
    }
    clock.paused = true;
    clock.ahead = 0;
    picture(WIDTH, HEIGHT);
    expect(wheat.bought).toBeCloseTo(10_000, 0);
    expect(world.resource(Money).balance - before).toBeCloseTo(wheat.paid, 3);
    expect(wheat.paid).toBeGreaterThan(500);
    await frame("countryside-sold", site.position, 160, site.heading + 0.6);
    for (const { id } of [barn, silo]) deleteStructure(world, id);
});

test("another map gets its own, and leaves nothing of the last", () => {
    const { world } = app;
    const before = [...world.resource(Roads).graph.roads.keys()];
    const { nextId } = world.resource(Structures);
    regenerate(world, { seed: 77, size: 2048 });
    for (let i = 0; i < 3; i++) world.step(1 / 60);
    const { roads } = world.resource(Roads).graph;
    expect(before.some((id) => roads.has(id))).toBe(false);
    expect(roads.size).toBeGreaterThan(5);
    expect(world.resource(Structures).list.filter((s) => s.public)).toHaveLength(world.resource(Countryside).layout!.markets.length);
    // The player's own buildings are numbered as if there were no others.
    expect(world.resource(Structures).nextId).toBe(nextId);
});

test("on other land the neighbours' fields are drawn where they are, clear of the rivers", async () => {
    const { world } = app;
    const { cover } = world.resource(Ground);
    const at = (x: number, z: number) => {
        const [i, j] = [cover.cell(x), cover.cell(z)];
        return (cover.pageAt(i >> 6, j >> 6)?.data[(j & 63) * 64 + (i & 63)] ?? 0) & FIELD_ID;
    };
    // The same numbers on two maps, one after the other, as when choosing land in the main menu.
    world.resource(Intake).sandbox = false;
    for (const seed of [77, 4321]) {
        regenerate(world, { ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed });
        for (let i = 0; i < 4; i++) world.step(1 / 60);
    }
    const map = world.resource(Terrain).map!;
    const { plots } = world.resource(Land);
    const { list } = world.resource(Fields);
    expect(map.settings.seed).toBe(4321);
    expect(list.length).toBeGreaterThan(20);
    const wrong: string[] = [];
    const half = map.settings.size / 2 - 10;
    for (let x = -half; x < half; x += 23)
        for (let z = -half; z < half; z += 23) {
            const field = list.find((f) => pointInPolygon(x, z, f.points));
            // The grid is a meter wide: right on an edge it may go either way.
            if (at(x, z) === (field?.id ?? 0) || list.some((f) => closestOnPolygon(x, z, f.points).distance < 1.5)) continue;
            wrong.push(`${x},${z}: ${at(x, z)}`);
        }
    expect(wrong).toEqual([]);
    // One beside a river, from above.
    const beside = plots.filter((p) => p.owner && p.field && polygonArea(p.field) < polygonArea(p.points) * 0.8 && cellsInside(p.points, map).some((k) => map.heights[k]! <= 0));
    expect(beside.length).toBeGreaterThan(0);
    world.resource(Dock).panel = "land";
    for (const [i, plot] of beside.slice(0, 3).entries()) await frame(`countryside-river-field-${i}`, center(plot.points), 620, 0);
    const none = list.filter((f) => cellsInside(f.points, map).some((k) => map.heights[k]! <= 0));
    expect(none.map((f) => f.id)).toEqual([]);
});
