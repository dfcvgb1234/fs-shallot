import { bounds, type Point2, pointInPolygon } from "../fields/geometry";
import { decodeRoad, encodeRoad, PAGE, type PagedGrid, ROAD_DEEP, ROAD_FAR, type Surface, SURFACES } from "../terrain/ground";

type Grid = PagedGrid<Uint8Array<ArrayBuffer>>;
export type Box = [minX: number, minZ: number, maxX: number, maxZ: number];
export interface Surfaced {
    surface: Surface;
    points: readonly Point2[];
}

/** Meters past an outline that distances are kept for: enough for soft edges and the grass beside them. */
const REACH = 3;
/** Meters over which two areas of the same surface melt together, so none shows a seam where they share an edge. */
const MELT = 2;

/** Distance from a point to a segment. */
function toSegment(x: number, z: number, a: Point2, b: Point2): number {
    const [ux, uz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz || 1)));
    return Math.hypot(x - a[0] - ux * t, z - a[1] - uz * t);
}

/**
 * Signed distances from each cell center of a square to an outline, negative inside. Only edges near the
 * square are measured, so a cell far from every edge costs nothing: it gets ROAD_FAR or −ROAD_DEEP.
 */
function measure(points: readonly Point2[], x0: number, z0: number, out: Float32Array): void {
    const reach = Math.max(REACH, ROAD_DEEP);
    const edges: [Point2, Point2][] = [];
    for (let i = 0; i < points.length; i++) {
        const a = points[i]!;
        const b = points[(i + 1) % points.length]!;
        if (Math.max(a[0], b[0]) < x0 - reach || Math.min(a[0], b[0]) > x0 + PAGE + reach) continue;
        if (Math.max(a[1], b[1]) < z0 - reach || Math.min(a[1], b[1]) > z0 + PAGE + reach) continue;
        // A long slanted edge can pass by at a distance.
        const middle = PAGE / 2;
        if (toSegment(x0 + middle, z0 + middle, a, b) > middle * Math.SQRT2 + reach) continue;
        edges.push([a, b]);
    }
    if (edges.length === 0) {
        out.fill(pointInPolygon(x0 + PAGE / 2, z0 + PAGE / 2, points) ? -ROAD_DEEP : ROAD_FAR);
        return;
    }
    for (let j = 0; j < PAGE; j++)
        for (let i = 0; i < PAGE; i++) {
            const x = x0 + i + 0.5;
            const z = z0 + j + 0.5;
            let distance = Infinity;
            for (const [a, b] of edges) distance = Math.min(distance, toSegment(x, z, a, b));
            out[j * PAGE + i] = pointInPolygon(x, z, points) ? Math.max(-ROAD_DEEP, -distance) : Math.min(ROAD_FAR, distance);
        }
}

/** The union of two shapes' distances, melted together where both edges are close. */
function melt(a: number, b: number): number {
    const h = Math.max(0, 1 - Math.abs(a - b) / MELT);
    return Math.min(a, b) - (h * h * MELT) / 4;
}

/**
 * Redraw the areas on every page that `box` (meters) touches, in the order they were made: a later one takes
 * the ground from those under it. Pages left without any area are dropped.
 */
export function drawAreas(grid: Grid, areas: readonly Surfaced[], box: Box): void {
    const last = grid.size - 1;
    if (last < 0) return;
    const page = (v: number) => Math.max(0, Math.min(last, grid.cell(v))) >> 6;
    const measured = new Float32Array(PAGE * PAGE);
    const cells = new Float32Array(PAGE * PAGE * SURFACES.length);
    const near = areas.map((area) => ({ area, box: grow(bounds(area.points)) }));
    for (let pz = page(box[1] - REACH); pz <= page(box[3] + REACH); pz++)
        for (let px = page(box[0] - REACH); px <= page(box[2] + REACH); px++) {
            const x0 = px * PAGE - grid.size / 2;
            const z0 = pz * PAGE - grid.size / 2;
            cells.fill(ROAD_FAR);
            for (const { area, box: b } of near) {
                if (b[0] > x0 + PAGE || b[2] < x0 || b[1] > z0 + PAGE || b[3] < z0) continue;
                const channel = SURFACES.indexOf(area.surface);
                measure(area.points, x0, z0, measured);
                for (let k = 0; k < measured.length; k++) {
                    const distance = measured[k]!;
                    for (let c = 0; c < SURFACES.length; c++) {
                        const at = k * SURFACES.length + c;
                        cells[at] = c === channel ? melt(cells[at]!, distance) : Math.max(cells[at]!, -distance);
                    }
                }
            }
            const old = grid.pageAt(px, pz);
            if (!cells.some((v) => v < REACH)) {
                if (old) grid.remove(old);
                continue;
            }
            const target = old ?? grid.ensure(px, pz);
            for (let k = 0; k < cells.length; k++) target.data[k] = encodeRoad(cells[k]!);
            grid.touch(target);
        }
}

function grow([x0, z0, x1, z1]: Box): Box {
    return [x0 - REACH, z0 - REACH, x1 + REACH, z1 + REACH];
}

/** The surface drawn at a ground point, or null. */
export function surfaceAt(grid: Grid, x: number, z: number): Surface | null {
    const [i, j] = [grid.cell(x), grid.cell(z)];
    let best = 0;
    let surface: Surface | null = null;
    for (const [c, name] of SURFACES.entries()) {
        const distance = decodeRoad(grid.get(i, j, c));
        if (distance >= best) continue;
        best = distance;
        surface = name;
    }
    return surface;
}
