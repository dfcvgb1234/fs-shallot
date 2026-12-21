import { expect, test } from "bun:test";
import { mulberry32 } from "../terrain/noise";
import { type Point2, pointInPolygon } from "./geometry";
import { HARVESTER, harvestPath, randomEdgePoint } from "./harvest";

const SHAPES: Record<string, Point2[]> = {
    square: [
        [-30, -20],
        [25, -25],
        [30, 20],
        [-25, 25],
    ],
    long: [
        [0, 0],
        [120, 10],
        [118, 40],
        [-2, 30],
    ],
    triangle: [
        [0, 0],
        [60, 0],
        [10, 45],
    ],
    // Concave: an L shape.
    ell: [
        [0, 0],
        [50, 0],
        [50, 15],
        [15, 15],
        [15, 50],
        [0, 50],
    ],
};

/** Whether a point lies under the harvester's footprint somewhere along a path. */
function covered(path: readonly Point2[], x: number, z: number): boolean {
    for (let i = 1; i < path.length; i++) {
        const [ax, az] = path[i - 1]!;
        const [bx, bz] = path[i]!;
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 1e-9) continue;
        const hx = (bx - ax) / length;
        const hz = (bz - az) / length;
        const along = (x - ax) * hx + (z - az) * hz;
        const across = Math.abs((x - ax) * hz - (z - az) * hx);
        if (along >= -HARVESTER.length / 2 && along <= length + HARVESTER.length / 2 && across <= HARVESTER.width / 2)
            return true;
    }
    return false;
}

for (const [name, points] of Object.entries(SHAPES)) {
    test(`the harvest path covers every point of a ${name} field`, () => {
        const random = mulberry32(7);
        for (let trial = 0; trial < 4; trial++) {
            const start = randomEdgePoint(points, random);
            const path = [start, ...harvestPath(points, start)];
            expect(path.length).toBeGreaterThan(2);
            const xs = points.map((p) => p[0]);
            const zs = points.map((p) => p[1]);
            let missed = 0;
            for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.7)
                for (let z = Math.min(...zs); z <= Math.max(...zs); z += 0.7)
                    if (pointInPolygon(x, z, points) && !covered(path, x, z)) missed++;
            expect(missed).toBe(0);
        }
    });
}

test("lanes run parallel to the longest edge and alternate direction", () => {
    const points = SHAPES.long!;
    const path = harvestPath(points, [0, 0]);
    // Longest edge is (0,0)→(120,10).
    const ax = 120 / Math.hypot(120, 10);
    const az = 10 / Math.hypot(120, 10);
    for (let i = 0; i + 1 < path.length; i += 2) {
        const [x0, z0] = path[i]!;
        const [x1, z1] = path[i + 1]!;
        const length = Math.hypot(x1 - x0, z1 - z0);
        const dot = ((x1 - x0) * ax + (z1 - z0) * az) / length;
        expect(Math.abs(dot)).toBeCloseTo(1, 5);
        if (i >= 2) {
            const [px0, pz0] = path[i - 2]!;
            const [px1, pz1] = path[i - 1]!;
            expect(Math.sign((x1 - x0) * ax + (z1 - z0) * az)).toBe(-Math.sign((px1 - px0) * ax + (pz1 - pz0) * az));
        }
    }
    // The first lane starts at the end near the start point.
    expect(Math.hypot(path[0]![0], path[0]![1])).toBeLessThan(Math.hypot(path[1]![0], path[1]![1]));
});

test("spawn points lie on the outline", () => {
    const points = SHAPES.triangle!;
    const random = mulberry32(3);
    for (let i = 0; i < 50; i++) {
        const [x, z] = randomEdgePoint(points, random);
        const onEdge = points.some((p, j) => {
            const q = points[(j + 1) % points.length]!;
            const cross = (q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0]);
            const within =
                Math.min(p[0], q[0]) - 1e-9 <= x &&
                x <= Math.max(p[0], q[0]) + 1e-9 &&
                Math.min(p[1], q[1]) - 1e-9 <= z &&
                z <= Math.max(p[1], q[1]) + 1e-9;
            return Math.abs(cross) < 1e-6 * Math.hypot(q[0] - p[0], q[1] - p[1]) && within;
        });
        expect(onEdge).toBe(true);
    }
});
