import { expect, test } from "bun:test";
import { arcTo, bendVia, type Curve, RoadGraph, route } from ".";
import type { Point2 } from "../fields/geometry";
import { GrainTruck } from "../vehicles/models";

/** Largest turn between neighbouring stretches of a path, radians. */
function sharpest(path: readonly Point2[]): number {
    let most = 0;
    for (let i = 1; i + 1 < path.length; i++) {
        const [a, b, c] = [path[i - 1]!, path[i]!, path[i + 1]!];
        const u = [b[0] - a[0], b[1] - a[1]] as const;
        const v = [c[0] - b[0], c[1] - b[1]] as const;
        most = Math.max(most, Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])));
    }
    return most;
}

/** Add a curve as a road, with only its ends joining others. */
function addCurve(graph: RoadGraph, { path }: Curve): number {
    return graph.addRoad(path, "asphalt-road", new Set(path.slice(2).map((_, i) => i + 1)));
}

test("a bend leaves toward the bend point, arrives from it, and is smooth between", () => {
    const curve = bendVia([0, 0], [60, 0], [60, 60]);
    expect(curve.path[0]).toEqual([0, 0]);
    expect(curve.path[curve.path.length - 1]).toEqual([60, 60]);
    expect(curve.path.length).toBeGreaterThan(8);
    expect(curve.path.length).toBeLessThan(30);
    expect(sharpest(curve.path)).toBeLessThan(0.2);
    expect(curve.direction[0]).toBeCloseTo(0);
    expect(curve.direction[1]).toBeCloseTo(1);
    // A symmetric right-angle Bézier is tightest at its middle, with radius leg / √2.
    expect(curve.radius).toBeCloseTo(60 / Math.SQRT2, 0);

    // In line: straight. Doubling back, or a hairpin: too tight to build.
    expect(bendVia([0, 0], [20, 0], [50, 0]).path).toHaveLength(2);
    expect(bendVia([0, 0], [80, 0], [30, 0]).radius).toBeLessThan(3);
    expect(bendVia([0, 0], [40, 0], [0, 2]).radius).toBeLessThan(3);
});

test("an arc flows on from its start direction round a circle", () => {
    const quarter = arcTo([0, 0], [1, 0], [30, 30])!;
    expect(quarter.radius).toBeCloseTo(30);
    for (const [x, z] of quarter.path) expect(Math.hypot(x, z - 30)).toBeCloseTo(30);
    expect(quarter.direction[0]).toBeCloseTo(0);
    expect(quarter.direction[1]).toBeCloseTo(1);
    expect(sharpest(quarter.path)).toBeLessThan(0.16);
    // The other way round, mirrored.
    const left = arcTo([0, 0], [1, 0], [30, -30])!;
    for (const [x, z] of left.path) expect(Math.hypot(x, z + 30)).toBeCloseTo(30);
    expect(left.direction[1]).toBeCloseTo(-1);

    expect(arcTo([0, 0], [1, 0], [40, 0])!.path).toHaveLength(2);
    expect(arcTo([0, 0], [1, 0], [-40, 5])).toBeNull();
});

test("a curved road keeps its shape, and other roads join and cross it at junctions", () => {
    const graph = new RoadGraph();
    // Points a few meters apart on a 7 m wide road: they must not collapse into each other.
    const curve = arcTo([0, 0], [1, 0], [40, 40])!;
    const road = addCurve(graph, curve);
    expect(graph.roads.get(road)!.points).toHaveLength(curve.path.length);
    expect(graph.roadLength(road)).toBeCloseTo((Math.PI / 2) * 40, 0);

    // Joining partway round lands where it was aimed on the curve, not on one of its drawn points.
    const at: Point2 = [Math.sin(0.7) * 40, 40 - Math.cos(0.7) * 40];
    const branch = graph.addRoad([at, [at[0] + 30, at[1] - 30]], "dirt-road");
    const [x, z] = graph.roads.get(branch)!.points[0]!;
    expect(Math.hypot(x - at[0], z - at[1])).toBeLessThan(0.35);
    const junction = [...graph.nodes.values()].find((n) => n.x === x && n.z === z)!;
    expect(new Set(graph.edgesAt(junction.id).map((e) => e.road))).toEqual(new Set([road, branch]));
    expect(graph.edgesAt(junction.id)).toHaveLength(3);
    for (const edge of graph.edges.values()) expect(graph.edgeLength(edge)).toBeGreaterThan(0.2);

    // Crossing it makes a junction of four.
    const across = graph.addRoad([[0, 30], [60, 30]], "dirt-path");
    const four = [...graph.nodes.values()].filter((n) => {
        const roads = new Set(graph.edgesAt(n.id).map((e) => e.road));
        return roads.has(across) && roads.has(road);
    });
    expect(four).toHaveLength(1);
    expect(graph.edgesAt(four[0]!.id)).toHaveLength(4);
    expect(graph.roadLength(road)).toBeCloseTo((Math.PI / 2) * 40, 0);

    graph.deleteRoad(road);
    graph.deleteRoad(branch);
    graph.deleteRoad(across);
    expect(graph.nodes.size).toBe(0);
});

test("a road that crosses itself gets a junction there", () => {
    const graph = new RoadGraph();
    graph.addRoad([[0, 0], [60, 0], [60, 40], [30, 40], [30, -40]], "dirt-path");
    const crossing = [...graph.nodes.values()].find((n) => Math.abs(n.x - 30) < 1e-6 && Math.abs(n.z) < 1e-6)!;
    expect(graph.edgesAt(crossing.id)).toHaveLength(4);
});

test("vehicles stay on a curve, and take a tight one slower than a wide one", () => {
    const slowest = (radius: number) => {
        const graph = new RoadGraph();
        graph.addRoad([[-150, 0], [0, 0]], "asphalt-road");
        addCurve(graph, arcTo([0, 0], [1, 0], [radius, radius])!);
        graph.addRoad([[radius, radius], [radius, radius + 150]], "asphalt-road");
        const truck = new GrainTruck().place([-150, 0]);
        truck.drive(route(graph, [-150, 0], [radius, radius + 150], truck.topSpeed));
        let least = Infinity;
        while (truck.moving) {
            truck.advance(1 / 30);
            const [x, z] = truck.position;
            expect(graph.surfaceDistance(x, z)).toBeLessThan(-3);
            if (x > 0 && z < radius) least = Math.min(least, truck.speed);
        }
        expect(truck.position).toEqual([radius, radius + 150]);
        return least;
    };
    const tight = slowest(20);
    const wide = slowest(100);
    // √(3 m/s² × radius)
    expect(tight).toBeGreaterThan(6);
    expect(tight).toBeLessThan(9);
    expect(wide).toBeGreaterThan(14);
});
