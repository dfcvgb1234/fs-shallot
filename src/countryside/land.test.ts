import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { Areas } from "../areas";
import { targetAt } from "../build";
import { Money } from "../economy/money";
import { Fields } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Intake } from "../planning/intake";
import { Roads } from "../roads";
import { makeStructure, placementProblem, type Structure } from "../structures";
import { DEFAULT_SETTINGS, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { applyBrush, startStroke } from "../terrain/deform";
import { plantProblem } from "../vegetation/planted";
import { buyPlot, buyProblem, crossingProblem, earthReach, firstPlot, Land, landProblem, ontoLand, PLAYER, type Plot } from "./land";
import { addAreaCorner, AreaDraft, finishArea, startArea } from "../areas/draft";
import { addCorner, FieldDraft, finishField, startDrawing } from "../fields/draft";
import { addRoadPoint, finishRoad, planLeg, RoadDraft, startRoad } from "../roads/draft";
import { connect } from "../protocol";
import { inProcess } from "../sim/serve";

const square = (x: number, z: number, size = 100): Point2[] => [[x, z], [x + size, z], [x + size, z + size], [x, z + size]];
const plot = (id: number, points: Point2[], owner: number | null, price = 100_000): Plot => ({ id, points, field: null, byRoad: true, owner, price, usable: 9_000 });

/** Flat ground with plots 1 and 2 side by side for sale, 3 above them a neighbour's, and a public road along the bottom. */
async function withLand(check: (world: World, map: Heightmap) => void | Promise<void>) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        connect(world, inProcess(world));
        const map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), min: 5, max: 5 } as unknown as Heightmap;
        world.resource(Terrain).map = map;
        Object.assign(world.resource(Land), { enforced: true, neighbours: [{ id: 2, name: "Holt" }], plots: [plot(1, square(0, 0), null), plot(2, square(100, 0), null, 900_000), plot(3, square(0, 100, 200), 2)] });
        const { graph } = world.resource(Roads);
        graph.roads.get(graph.addRoad([[-300, -12], [300, -12]], "asphalt-road"))!.public = true;
        world.resource(Intake).sandbox = true;
        await check(world, map);
    } finally {
        app.dispose();
    }
}

test("land nobody owns is bought at its price, once, and a neighbour's isn't for sale", () =>
    withLand((world) => {
        const money = world.resource(Money);
        const before = money.balance;
        expect(buyProblem(world, 2)).toBe("You are €400,000 short");
        expect(buyPlot(world, 2)).toBe(false);
        expect(buyPlot(world, 3)).toBe(false);
        expect(money.balance).toBe(before);
        expect(buyPlot(world, 1)).toBe(true);
        expect(buyPlot(world, 1)).toBe(false);
        expect(money.balance).toBe(before - 100_000);
        expect(world.resource(Land).plots.map((p) => p.owner)).toEqual([PLAYER, null, 2]);
    }));

test("everything is built on the player's own land only, and pieces side by side count as one", () =>
    withLand(async (world) => {
        const { plots } = world.resource(Land);
        const field = async (points: Point2[]) => {
            startDrawing(world);
            for (const p of points) if (!addCorner(world, ...p)) return world.resource(FieldDraft).message;
            return (await finishField(world)) || "built";
        };
        const over: Point2[] = [[60, 20], [140, 20], [140, 80], [60, 80]];
        expect(await field(square(20, 20, 50))).toBe("That land isn't yours yet: you can buy it");
        expect(await field(square(-90, 20, 50))).toBe("You need land first: buy some from the Land panel");
        plots[0]!.owner = PLAYER;
        expect(await field(square(5, 5, 20))).toBe("built");
        expect(await field(over)).toBe("That land isn't yours yet: you can buy it");
        expect(await field([[50, 80], [90, 80], [90, 130]])).toBe("That land is Holt's");
        plots[1]!.owner = PLAYER;
        expect(await field(over)).toBe("built");
        // All of it can be used: to the very edge.
        expect(await field(square(0, 0))).toBe("built");

        startArea(world, "gravel");
        expect(addAreaCorner(world, 50, -30)).toBe(false);
        expect(world.resource(AreaDraft).message).toBe("That is outside your land");
        for (const p of square(150, 50, 20)) expect(addAreaCorner(world, ...p)).toBe(true);
        expect(await finishArea(world)).toBe("");

        const shed = (at: Point2): Structure => Object.assign(makeStructure("shed"), { position: at });
        expect(placementProblem(world, shed([170, 20]))).toBeNull();
        expect(placementProblem(world, shed([170, 101]))).toBe("That land is Holt's");
        expect(plantProblem(world, 180, 90)).toBe("");
        expect(plantProblem(world, 180, 110)).toBe("That land is Holt's");
        expect(targetAt(world, 50, 250)).toEqual({ kind: "plot", id: 3 });
    }));

test("a private road may cross the verge to join a public road, but not run off elsewhere", () =>
    withLand(async (world, map) => {
        world.resource(Land).plots[0]!.owner = PLAYER;
        startRoad(world, "dirt-road");
        expect(addRoadPoint(world, 50, 60)).toBe(true);
        expect(planLeg(world, map, -60, 60).problem).toBe("That is outside your land");
        expect(planLeg(world, map, 150, 60).problem).toBe("That land isn't yours yet: you can buy it");
        expect(planLeg(world, map, 50, -60).problem).toBe("That is outside your land");
        expect(addRoadPoint(world, 50, -11)).toBe(true);
        expect(await finishRoad(world)).toBe("");
    }));

test("nothing goes round land that isn't the player's", () =>
    withLand((world) => {
        const state = world.resource(Land);
        state.plots = [
            plot(1, [[0, 0], [300, 0], [300, 100], [0, 100]], PLAYER),
            plot(2, [[0, 100], [100, 100], [100, 200], [0, 200]], PLAYER),
            plot(3, [[200, 100], [300, 100], [300, 200], [200, 200]], PLAYER),
            plot(4, [[0, 200], [300, 200], [300, 300], [0, 300]], PLAYER),
            plot(5, [[100, 100], [200, 100], [200, 200], [100, 200]], null),
        ];
        expect(landProblem(world, square(50, 50, 200), true)).toBe("That land isn't yours yet: you can buy it");
        expect(landProblem(world, square(50, 50, 200))).toBe("");
        expect(landProblem(world, square(10, 210, 80), true)).toBe("");
    }));

test("corners just outside land on its edge, and earthworks fade out toward it", () =>
    withLand((world, map) => {
        const { plots } = world.resource(Land);
        plots[0]!.owner = plots[1]!.owner = PLAYER;
        expect(ontoLand(world, 50, -1.5)).toEqual([50, 0]);
        expect(ontoLand(world, -1, 101)).toEqual([0, 100]);
        expect(ontoLand(world, 50, 50)).toEqual([50, 50]);
        expect(ontoLand(world, 50, -80)).toEqual([50, -80]);
        const share = earthReach(world)!;
        expect([share(50, 50), share(100, 50), share(50, 120), share(50, -1)]).toEqual([1, 1, 0, 0]);
        expect(share(50, 4)).toBeCloseTo(0.5);
        const heights = new Float32Array(map.heights);
        applyBrush(heights, map.heights, new Float32Array(heights.length), 1024, [50, 90], { radius: 30, strength: 1 }, startStroke(heights, "raise"), 0.5, share);
        const at = (x: number, z: number) => heights[(z + 512) * RESOLUTION + x + 512]!;
        expect(at(50, 85)).toBeGreaterThan(6);
        expect(at(50, 101)).toBe(5);
    }));

test("the first land shown is near the market, good, and well within the money there is", () => {
    const near = plot(1, square(100, 0, 300), null, 90_000);
    near.usable = 88_000;
    const plots = [plot(2, square(0, 0, 300), null, 400_000), { ...near, id: 3, owner: 2 }, { ...near, id: 4, usable: 30_000 }, { ...near, id: 5, points: square(3000, 0, 300) }, near];
    expect(firstPlot(plots, [0, 0], 150_000)!.id).toBe(1);
    expect(firstPlot([], [0, 0], 1)).toBeNull();
});

test("a bridge needs the player's land at both ends, and may cross water that is nobody's", () =>
    withLand(async (world, map) => {
        const state = world.resource(Land);
        const { graph } = world.resource(Roads);
        // A river 40 m wide between plots 1 and 2, and plot 3 further along it on both sides.
        for (let k = 0; k < map.heights.length; k++) if (Math.abs(((k % RESOLUTION) / (RESOLUTION - 1) - 0.5) * 1024 - 125) < 20) map.heights[k] = -4;
        state.plots = [plot(1, square(5, 0), PLAYER), plot(2, square(145, 0), null), plot(3, [[0, 100], [250, 100], [250, 200], [0, 200]], 2)];
        const draw = async (...points: Point2[]) => {
            startRoad(world, "dirt-road");
            for (const p of points) if (!addRoadPoint(world, ...p)) return world.resource(RoadDraft).message;
            return (await finishRoad(world)) || "built";
        };
        expect(crossingProblem(world, [100, 50], [150, 50], graph)).toBe("That land isn't yours yet: you can buy it");
        expect(await draw([60, 50], [190, 50])).toBe("That land isn't yours yet: you can buy it");
        state.plots[1]!.owner = PLAYER;
        // The near bank belongs to nobody.
        state.plots[0]!.points = square(-20, 0);
        expect(await draw([60, 50], [190, 50])).toBe("That is outside your land");
        state.plots[0]!.points = square(5, 0);
        expect(await draw([60, 50], [190, 50])).toBe("built");
        expect([...graph.roads.values()].filter((r) => r.bridge && !r.public)).toHaveLength(1);
        // Over someone else's stretch of the river, from and to the player's own banks.
        state.plots.push(plot(4, [[115, 0], [135, 0], [135, 30], [115, 30]], 2));
        expect(await draw([60, 15], [190, 15])).toBe("That land is Holt's");
    }));

test("bridges are met only at their ends, and stand once in a place", () =>
    withLand(async (world, map) => {
        world.resource(Land).enforced = false;
        for (let k = 0; k < map.heights.length; k++) if (Math.abs(((k % RESOLUTION) / (RESOLUTION - 1) - 0.5) * 1024 - 125) < 20) map.heights[k] = -4;
        const { graph } = world.resource(Roads);
        const draw = async (...points: Point2[]) => {
            startRoad(world, "dirt-road");
            for (const p of points) if (!addRoadPoint(world, ...p)) return world.resource(RoadDraft).message;
            return finishRoad(world);
        };
        expect(await draw([60, 50], [125, 50])).toContain("dry land on the other side");
        expect(await draw([125, 50])).toContain("start on dry land");
        expect(await draw([60, 50], [190, 50])).toBe("");
        const bridge = [...graph.roads.values()].find((r) => r.bridge)!;
        expect(await draw([60, 30], [190, 70])).toBe("A bridge can't cross another road");
        // From end to end of the one there is.
        expect(await draw(bridge.points[0]!, bridge.points[1]!)).toBe("There is a bridge here already");
        // A road along the bank joins at its end, and so does a second bridge that starts there.
        const [x, z] = bridge.points[1]!;
        expect(await draw([x, z + 60], [x, z])).toBe("");
        expect(await draw([x, z], [70, z + 60])).toBe("");
        expect([...graph.roads.values()].filter((r) => r.bridge)).toHaveLength(2);
        const node = [...graph.nodes.values()].find((n) => Math.hypot(n.x - x, n.z - z) < 0.01)!;
        expect(graph.edgesAt(node.id)).toHaveLength(4);
    }));
