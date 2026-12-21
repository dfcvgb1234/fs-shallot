import { expect, test } from "bun:test";
import { DEFAULT_SETTINGS, generateHeightmap, PRESETS, RESOLUTION } from "../terrain/generate";
import { mulberry32 } from "../terrain/noise";
import { cardWidth, placeTufts, tuftSpacing } from "./crops";
import { type Point2, pointInPolygon, polygonArea } from "./geometry";
import { CombineHarvester } from "../vehicles";
import { harvestMargin, harvestOwners, harvestPath, randomEdgePoint } from "./harvest";

const combine = new CombineHarvester();
import { WHEAT_WIND } from "./wheat-material";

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
        if (along >= -combine.reach / 2 && along <= length + combine.reach / 2 && across <= combine.harvestWidth / 2)
            return true;
    }
    return false;
}

for (const [name, points] of Object.entries(SHAPES)) {
    test(`the harvest path covers every point of a ${name} field`, () => {
        const random = mulberry32(7);
        for (let trial = 0; trial < 4; trial++) {
            const start = randomEdgePoint(points, random);
            const path = [start, ...harvestPath(points, start, combine)];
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

/** Distance from a point to the outline. */
function outlineDistance(points: readonly Point2[], x: number, z: number): number {
    let best = Infinity;
    for (let i = 0; i < points.length; i++) {
        const a = points[i]!;
        const b = points[(i + 1) % points.length]!;
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
        best = Math.min(best, Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz));
    }
    return best;
}

for (const [name, points] of Object.entries(SHAPES)) {
    test(`with a margin, the path also covers the band just outside a ${name} field`, () => {
        const margin = 1.5;
        const start = randomEdgePoint(points, mulberry32(11));
        const path = [start, ...harvestPath(points, start, combine, margin)];
        const xs = points.map((p) => p[0]);
        const zs = points.map((p) => p[1]);
        let missed = 0;
        for (let x = Math.min(...xs) - margin; x <= Math.max(...xs) + margin; x += 0.5)
            for (let z = Math.min(...zs) - margin; z <= Math.max(...zs) + margin; z += 0.5)
                if ((pointInPolygon(x, z, points) || outlineDistance(points, x, z) <= margin) && !covered(path, x, z))
                    missed++;
        expect(missed).toBe(0);
    });
}

test("every wheat card, even one leaning over the edge, lies on cells its field owns", () => {
    for (const size of [256, 1024]) {
        const map = generateHeightmap({ ...DEFAULT_SETTINGS, ...PRESETS.Farmland, seed: 1234, size });
        const scale = size / 256;
        const points: Point2[] = SHAPES.square!.map(([x, z]) => [x * scale, z * scale]);
        const field = { id: 3, name: "", points, color: 0, crop: "wheat" as const, sown: 1 };
        const owners = harvestOwners([field], map);
        const area = polygonArea(points);
        const reach = cardWidth(tuftSpacing(area)) / 2 + WHEAT_WIND * 1.5;
        const cells = RESOLUTION - 1;
        const texel = (v: number) => Math.round((v / size + 0.5) * cells);
        let checked = 0;
        for (const tuft of placeTufts(field, map, area)) {
            for (const angle of [tuft.angle, tuft.angle + Math.PI / 2])
                for (const side of [-1, 1]) {
                    const x = tuft.x + Math.cos(angle) * reach * side;
                    const z = tuft.z + Math.sin(angle) * reach * side;
                    expect(owners[texel(z) * RESOLUTION + texel(x)]).toBe(3);
                    checked++;
                }
        }
        expect(checked).toBeGreaterThan(1000);
        expect(harvestMargin(field, size / cells)).toBeGreaterThan(reach);
    }
});

test("lanes run parallel to the longest edge and alternate direction", () => {
    const points = SHAPES.long!;
    const path = harvestPath(points, [0, 0], combine);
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
