import { type Heightmap, RESOLUTION } from "../terrain/generate";

/** A point on the ground plane: [x, z] in meters. Heights always come from the terrain. */
export type Point2 = [number, number];

/** Signed shoelace area; positive when the points run counter-clockwise seen from above (+y). */
export function signedArea(points: readonly Point2[]): number {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
        const [x1, z1] = points[i]!;
        const [x2, z2] = points[(i + 1) % points.length]!;
        sum += x1 * z2 - x2 * z1;
    }
    // Seen from +y with x right and z toward the viewer, counter-clockwise is negative in x/z.
    return -sum / 2;
}

/** Area of a simple polygon in m². */
export function polygonArea(points: readonly Point2[]): number {
    return Math.abs(signedArea(points));
}

/** Length of the closed outline in meters. */
export function perimeter(points: readonly Point2[]): number {
    let sum = 0;
    for (let i = 0; i < points.length; i++) {
        const [x1, z1] = points[i]!;
        const [x2, z2] = points[(i + 1) % points.length]!;
        sum += Math.hypot(x2 - x1, z2 - z1);
    }
    return sum;
}

/** Even-odd rule point-in-polygon test. */
export function pointInPolygon(x: number, z: number, points: readonly Point2[]): boolean {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i]!;
        const [xj, zj] = points[j]!;
        if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    return inside;
}

/**
 * Where the line at `z` runs inside a polygon: [from, to] pairs of x, left to right. Agrees with
 * pointInPolygon, and is the fast way to visit everything in a large field.
 */
export function rowSpans(points: readonly Point2[], z: number): [number, number][] {
    const xs: number[] = [];
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const [xi, zi] = points[i]!;
        const [xj, zj] = points[j]!;
        if (zi > z !== zj > z) xs.push(((xj - xi) * (z - zi)) / (zj - zi) + xi);
    }
    xs.sort((a, b) => a - b);
    const spans: [number, number][] = [];
    for (let i = 0; i + 1 < xs.length; i += 2) spans.push([xs[i]!, xs[i + 1]!]);
    return spans;
}

function orient(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
    return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

/** True when segments ab and cd properly cross (touching at an endpoint does not count). */
export function segmentsCross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
    const d1 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
    const d2 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
    const d3 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
    const d4 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
    return d1 * d2 < 0 && d3 * d4 < 0;
}

/**
 * Whether the polygon's outline crosses itself. With `open`, the closing edge (last → first)
 * is left out: use that while a field is still being drawn.
 */
export function selfIntersects(points: readonly Point2[], open = false): boolean {
    const n = points.length;
    const edges = open ? n - 1 : n;
    for (let i = 0; i < edges; i++) {
        const a = points[i]!;
        const b = points[(i + 1) % n]!;
        for (let j = i + 2; j < edges; j++) {
            // Neighbouring edges share a corner; the first and last edge do too when closed.
            if (!open && i === 0 && j === n - 1) continue;
            if (segmentsCross(a, b, points[j]!, points[(j + 1) % n]!)) return true;
        }
    }
    return false;
}

/** Axis-aligned bounds [minX, minZ, maxX, maxZ]. */
export function bounds(points: readonly Point2[]): [number, number, number, number] {
    let minX = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of points) {
        minX = Math.min(minX, x);
        minZ = Math.min(minZ, z);
        maxX = Math.max(maxX, x);
        maxZ = Math.max(maxZ, z);
    }
    return [minX, minZ, maxX, maxZ];
}

/** Mean of the corners: a label position, not the area centroid. */
export function center(points: readonly Point2[]): Point2 {
    let x = 0;
    let z = 0;
    for (const p of points) {
        x += p[0];
        z += p[1];
    }
    return [x / points.length, z / points.length];
}

/**
 * Heightmap sample indices (row-major, as in `Heightmap.heights`) whose positions lie inside
 * the polygon. Each sample stands for one cell of `cellSize²`, so count × cellSize² ≈ area.
 */
export function cellsInside(points: readonly Point2[], map: Heightmap): number[] {
    const n = RESOLUTION;
    const size = map.settings.size;
    const cell = size / (n - 1);
    const [minX, minZ, maxX, maxZ] = bounds(points);
    const toIndex = (v: number) => (v / size + 0.5) * (n - 1);
    const i0 = Math.max(0, Math.ceil(toIndex(minX)));
    const i1 = Math.min(n - 1, Math.floor(toIndex(maxX)));
    const j0 = Math.max(0, Math.ceil(toIndex(minZ)));
    const j1 = Math.min(n - 1, Math.floor(toIndex(maxZ)));
    const out: number[] = [];
    for (let j = j0; j <= j1; j++) {
        const z = j * cell - size / 2;
        for (let i = i0; i <= i1; i++) {
            const x = i * cell - size / 2;
            if (pointInPolygon(x, z, points)) out.push(j * n + i);
        }
    }
    return out;
}
