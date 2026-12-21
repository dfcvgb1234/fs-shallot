import { expect, test } from "bun:test";
import { OFF_ROAD_SPEED, ROAD_TYPES, RoadGraph, roadDistanceField, route } from ".";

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
    const cells = 128;
    const size = 128; // 1 m cells
    const field = roadDistanceField(graph, size, cells);
    const at = (x: number, z: number, channel: 0 | 1) => field[((z + 64) * (cells + 1) + (x + 64)) * 2 + channel]!;
    expect(at(0, 0, 0)).toBeCloseTo(-3.5);
    expect(at(0, 5, 0)).toBeCloseTo(1.5);
    expect(at(0, 30, 0)).toBe(8); // capped far away
    expect(at(0, 0, 1)).toBeGreaterThan(0); // no dirt there
    expect(at(0, -20, 1)).toBeCloseTo(-1.5);
    expect(at(2, -20, 1)).toBeCloseTo(0.5);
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
    expect(direct).toEqual([{ x: 10, z: 150, maxSpeed: OFF_ROAD_SPEED * top }]);

    // Through a junction onto a second road.
    graph.addRoad([[100, 0], [100, 200]], "dirt-road");
    const turn = route(graph, [-190, 5], [100, 195], top);
    const corner = turn.find((w) => w.x === 100 && w.z === 0);
    expect(corner).toBeDefined();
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
