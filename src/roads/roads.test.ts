import { expect, test } from "bun:test";
import { decodeRoad, Ground } from "../terrain/ground";
import { closestOnSegment, drawRoad, eraseRoad, OFF_ROAD_SPEED, ROAD_TYPES, RoadGraph, roadOutline, route } from ".";
import type { Point2 } from "../fields/geometry";

test("roads join where their points meet, split where they end on one, and cross at junctions", () => {
    const graph = new RoadGraph();
    const main = graph.addRoad([[-50, 0], [50, 0]], "asphalt-road");
    expect(graph.nodes.size).toBe(2);
    expect(graph.edges.size).toBe(1);

    // A road ending 2 m from the main road's middle snaps onto it and splits it.
    const branch = graph.addRoad([[0, 40], [0, 2]], "dirt-road");
    expect(graph.edges.size).toBe(3);
    const junction = [...graph.nodes.values()].find((n) => n.x === 0 && n.z === 0)!;
    expect(junction).toBeDefined();
    expect(graph.edgesAt(junction.id)).toHaveLength(3);

    // A road starting near the main road's end reuses that node.
    graph.addRoad([[51, 1], [80, 30]], "dirt-path");
    expect([...graph.nodes.values()].filter((n) => n.x === 50 && n.z === 0)).toHaveLength(1);
    expect(graph.edgesAt([...graph.nodes.values()].find((n) => n.x === 50)!.id)).toHaveLength(2);

    // Crossing the branch adds a junction on both.
    const cross = graph.addRoad([[-20, 20], [20, 20]], "asphalt-path");
    const crossing = [...graph.nodes.values()].find((n) => Math.abs(n.x) < 1e-9 && Math.abs(n.z - 20) < 1e-9)!;
    expect(crossing).toBeDefined();
    expect(graph.edgesAt(crossing.id)).toHaveLength(4);
    expect(graph.roadLength(cross)).toBeCloseTo(40);
    expect(graph.roadLength(branch)).toBeCloseTo(40);
    expect(graph.roadLength(main)).toBeCloseTo(100);

    // What's under a point.
    expect(graph.edgeAt(10, 3)?.road).toBe(main); // 7 m wide: 3 m off the centerline is on it
    expect(graph.edgeAt(10, 4)).toBeNull();
    expect(graph.surfaceDistance(10, 0)).toBeCloseTo(-3.5);

    // Deleting a road removes its edges and the nodes only it used; the others stay whole.
    graph.deleteRoad(cross);
    expect(graph.roads.has(cross)).toBe(false);
    expect([...graph.edges.values()].some((e) => e.road === cross)).toBe(false);
    expect(graph.nodes.has(crossing.id)).toBe(true); // still on the branch
    expect([...graph.nodes.values()].some((n) => n.x === -20)).toBe(false);
    expect(graph.roadLength(branch)).toBeCloseTo(40);
});

test("the distance field is negative on a road and holds asphalt and dirt apart", () => {
    const graph = new RoadGraph();
    graph.addRoad([[-40, 0], [40, 0]], "asphalt-road");
    graph.addRoad([[0, -40], [0, -10]], "dirt-path");
    const { roads: grid } = Ground.create();
    grid.reset(1024);
    for (const road of graph.roads.values()) drawRoad(grid, road);
    const at = (x: number, z: number, channel: 0 | 1) => decodeRoad(grid.get(grid.cell(x), grid.cell(z), channel));
    // Cell centers are half a meter off the whole meters.
    expect(at(0, 0, 0)).toBeCloseTo(-3, 1);
    expect(at(0, 5, 0)).toBeCloseTo(2, 1);
    expect(at(0, 30, 0)).toBe(8); // capped far away
    expect(at(0, 0, 1)).toBeGreaterThan(0); // no dirt there
    expect(at(0, -20, 1)).toBeCloseTo(-1, 1);
    expect(at(2, -20, 1)).toBeCloseTo(1, 1);
    // Only the ground near roads takes memory.
    expect(grid.pages.size).toBeLessThanOrEqual(8);

    // Erasing one road leaves the other whole.
    const path = [...graph.roads.values()].find((r) => r.type === "dirt-path")!;
    eraseRoad(grid, path, [...graph.roads.values()].filter((r) => r !== path));
    expect(at(0, -20, 1)).toBe(8);
    expect(at(0, 0, 0)).toBeCloseTo(-3, 1);
});

test("routes take roads only when they save time", () => {
    const graph = new RoadGraph();
    // An asphalt road along z = 0 from x −200 to 200.
    graph.addRoad([[-200, 0], [200, 0]], "asphalt-road");
    const top = 10;

    // Both ends 20 m off the road, 300 m apart along it: worth driving on the road.
    const along = route(graph, [-150, 20], [150, 20], top);
    expect(along.length).toBe(3);
    expect(along[0]).toMatchObject({ x: -150, z: 0, maxSpeed: OFF_ROAD_SPEED * top });
    expect(along[1]).toMatchObject({ x: 150, z: 0, maxSpeed: top });
    expect(along[2]).toMatchObject({ x: 150, z: 20, maxSpeed: OFF_ROAD_SPEED * top });

    // Far from the road and close together: straight across country.
    const direct = route(graph, [-10, 150], [10, 150], top);
    expect(along.map((w) => w.why)).toEqual(["Get onto the asphalt road", "Leave the asphalt road", "Arrive"]);
    expect(direct).toEqual([{ x: 10, z: 150, maxSpeed: OFF_ROAD_SPEED * top, why: "Arrive" }]);

    // Through a junction onto a second road.
    graph.addRoad([[100, 0], [100, 200]], "dirt-road");
    const turn = route(graph, [-190, 5], [100, 195], top);
    const corner = turn.find((w) => w.x === 100 && w.z === 0);
    expect(corner!.why).toBe("Turn onto the dirt road");
    expect(turn[turn.length - 1]).toMatchObject({ x: 100, z: 195 });
    // On the dirt road the speed is the dirt road's.
    expect(turn.find((w) => w.x === 100 && w.z > 100)!.maxSpeed).toBeCloseTo(ROAD_TYPES["dirt-road"].speed * top);
});

test("a slow road is avoided when driving around it is quicker", () => {
    const graph = new RoadGraph();
    // A dirt path that zigzags: following it is longer than the straight line, at barely more speed.
    graph.addRoad([[0, 0], [50, 60], [100, 0], [150, 60], [200, 0]], "dirt-path");
    const way = route(graph, [0, 0], [200, 0], 10);
    expect(way).toHaveLength(1);
});

test("preferring roads follows the zigzag that the quickest route skips, and drives straight with no road near", () => {
    const graph = new RoadGraph();
    const nodes: Point2[] = [
        [0, 0],
        [50, 60],
        [100, 0],
        [150, 60],
        [200, 0],
    ];
    graph.addRoad(nodes, "dirt-path");
    const way = route(graph, [0, -4], [200, -4], 10, { preferRoads: true });
    // Onto the road at its start, along every bend, off at its end.
    expect(way.map((w) => [w.x, w.z])).toEqual([...nodes, [200, -4]]);
    expect(way[1]!.maxSpeed).toBeCloseTo(ROAD_TYPES["dirt-path"].speed * 10);

    expect(way.map((w) => w.why)).toEqual([
        "Get onto the dirt path",
        ...Array(3).fill("Follow the dirt path"),
        "Leave the dirt path",
        "Arrive",
    ]);

    const far = route(graph, [0, 600], [200, 600], 10, { preferRoads: true });
    expect(far).toHaveLength(1);
    expect(far[0]!.maxSpeed).toBeCloseTo(OFF_ROAD_SPEED * 10);
});

test("a route to a field follows the road round to where it first comes close, then goes in", () => {
    // Like a barn whose road turns the corner and runs along the field: straight across is much shorter.
    const graph = new RoadGraph();
    graph.addRoad(
        [
            [0, 5],
            [-60, 5],
            [-60, -70],
        ],
        "dirt-road",
    );
    const field: Point2[] = [
        [-70, -20],
        [-70, -80],
        [-130, -80],
        [-130, -20],
    ];
    const way = route(graph, [0, 0], [-100, -50], 10, { preferRoads: true, area: field });
    const entry = way[way.length - 1]!;
    // The corner of the field nearest the road's approach, reached from right beside it.
    expect(entry.x).toBeCloseTo(-70);
    expect(entry.z).toBeCloseTo(-20);
    expect(way.map((w) => [Math.round(w.x), Math.round(w.z)])).toEqual([
        [0, 5],
        [-60, 5],
        [-60, -20],
        [-70, -20],
    ]);
    // With no roads at all, straight to the nearest point of the field.
    const bare = route(new RoadGraph(), [0, 0], [-100, -50], 10, { preferRoads: true, area: field });
    expect(bare.map((w) => [w.x, w.z])).toEqual([[-70, -20]]);
});

test("road outlines sit half the road's width from its centerline", () => {
    const distance = (p: Point2, line: readonly Point2[]) =>
        Math.min(
            ...line.slice(1).map((b, i) => {
                const a = line[i]!;
                return closestOnSegment(p[0], p[1], { x: a[0], z: a[1] }, { x: b[0], z: b[1] }).distance;
            }),
        );
    const straight: Point2[] = [
        [0, 0],
        [40, 0],
    ];
    const loop = roadOutline(straight, 6);
    for (const p of loop) expect(distance(p, straight)).toBeCloseTo(3, 6);
    // Rounded ends reach 3 m past each end.
    expect(Math.min(...loop.map((p) => p[0]))).toBeCloseTo(-3);
    expect(Math.max(...loop.map((p) => p[0]))).toBeCloseTo(43);

    const bend: Point2[] = [
        [0, 0],
        [40, 0],
        [40, 30],
        [10, 50],
    ];
    const bent = roadOutline(bend, 7);
    expect(bent[0]![0]).toBeCloseTo(bent[bent.length - 1]![0]);
    expect(bent[0]![1]).toBeCloseTo(bent[bent.length - 1]![1]);
    for (const p of bent) {
        expect(distance(p, bend)).toBeGreaterThan(3.5 - 1e-6);
        expect(distance(p, bend)).toBeLessThan(3.5 * 1.5);
    }
    // One point: a circle the road's width.
    for (const p of roadOutline([[5, 5]], 3)) expect(Math.hypot(p[0] - 5, p[1] - 5)).toBeCloseTo(1.5);
});
