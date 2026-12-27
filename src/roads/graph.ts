import type { Point2 } from "../fields/geometry";
import { encodeRoad, PAGE, type Page, type PagedGrid, ROAD_FAR } from "../terrain/ground";

type RoadGrid = PagedGrid<Uint8Array<ArrayBuffer>>;

/** The kinds of road a player can build. */
export type RoadType = "dirt-path" | "dirt-road" | "asphalt-path" | "asphalt-road";

export interface RoadSpec {
    label: string;
    /** meters, edge to edge */
    width: number;
    surface: "dirt" | "asphalt";
    /** share of a vehicle's top speed it can drive on this surface */
    speed: number;
}

export const ROAD_TYPES: Record<RoadType, RoadSpec> = {
    "dirt-path": { label: "Dirt path", width: 3, surface: "dirt", speed: 0.55 },
    "dirt-road": { label: "Dirt road", width: 6, surface: "dirt", speed: 0.7 },
    "asphalt-path": { label: "Asphalt path", width: 3, surface: "asphalt", speed: 0.8 },
    "asphalt-road": { label: "Asphalt road", width: 7, surface: "asphalt", speed: 1 },
};
export const ROAD_TYPE_LIST = Object.keys(ROAD_TYPES) as RoadType[];

/** Share of top speed off any road. */
export const OFF_ROAD_SPEED = 0.45;

export interface RoadNode {
    id: number;
    x: number;
    z: number;
    /** a point partway round a curve, not an end, corner or junction: other roads join the curve, not this point */
    curve?: boolean;
}

/** A straight piece of road between two nodes. `road` is the drawn road it belongs to. */
export interface RoadEdge {
    id: number;
    a: number;
    b: number;
    type: RoadType;
    road: number;
}

/** One road as the player drew it: its type and its centerline's points (for display and deletion). */
export interface Road {
    id: number;
    type: RoadType;
    points: Point2[];
    /** came with the map: nobody's to pull down */
    public?: boolean;
    /** for a bridge, which runs straight from its first point to its last: the ground's height at both */
    bridge?: Bridge;
}

export interface Bridge {
    from: number;
    to: number;
}

/** Height of a bridge's deck a share `t` of the way over it: a low arch. */
export const deckHeight = ({ from, to }: Bridge, t: number): number => from + (to - from) * t + 0.08 + 0.7 * Math.sin(Math.PI * Math.max(0, Math.min(1, t)));

/** Shortest edge a split leaves, meters. */
const MIN_EDGE = 0.3;

/**
 * The road network: drawn roads, split into edges between nodes. Roads that meet share a node, so the
 * network can be searched for routes (see `./route`).
 */
export class RoadGraph {
    nodes = new Map<number, RoadNode>();
    edges = new Map<number, RoadEdge>();
    roads = new Map<number, Road>();
    private nextId = 1;
    /** bumped on any change */
    version = 0;

    /** A copy to try things on. */
    clone(): RoadGraph {
        const copy = new RoadGraph();
        copy.nodes = new Map([...this.nodes].map(([id, node]) => [id, { ...node }]));
        copy.edges = new Map([...this.edges].map(([id, edge]) => [id, { ...edge }]));
        copy.roads = new Map(this.roads);
        copy.nextId = this.nextId;
        copy.version = this.version;
        return copy;
    }

    node(id: number): RoadNode {
        return this.nodes.get(id)!;
    }

    /** The bridge an edge runs over, if it does. */
    bridgeOf(edge: RoadEdge): Bridge | undefined {
        return this.roads.get(edge.road)?.bridge;
    }

    /** Edges touching a node. */
    edgesAt(node: number): RoadEdge[] {
        const out: RoadEdge[] = [];
        for (const edge of this.edges.values()) if (edge.a === node || edge.b === node) out.push(edge);
        return out;
    }

    edgeLength(edge: RoadEdge): number {
        const a = this.node(edge.a);
        const b = this.node(edge.b);
        return Math.hypot(b.x - a.x, b.z - a.z);
    }

    /** Total length of a drawn road. */
    roadLength(road: number): number {
        let sum = 0;
        for (const edge of this.edges.values()) if (edge.road === road) sum += this.edgeLength(edge);
        return sum;
    }

    /**
     * Where a point would join the network, within `radius`: an existing node, or the nearest point on an
     * edge. Null when nothing is that close.
     */
    snap(x: number, z: number, radius: number): { node: number } | { edge: number; t: number; at: Point2 } | null {
        let best: { node: number } | null = null;
        let bestDistance = radius;
        for (const node of this.nodes.values()) {
            if (node.curve) continue;
            const distance = Math.hypot(node.x - x, node.z - z);
            if (distance <= bestDistance) {
                bestDistance = distance;
                best = { node: node.id };
            }
        }
        // A node within the radius wins over a closer point mid-edge, so ends join cleanly.
        if (best) return best;
        let onEdge: { edge: number; t: number; at: Point2 } | null = null;
        bestDistance = radius;
        for (const edge of this.edges.values()) {
            // A bridge is only joined at its ends.
            if (this.bridgeOf(edge)) continue;
            const p = closestOnSegment(x, z, this.node(edge.a), this.node(edge.b));
            if (p.distance <= bestDistance) {
                bestDistance = p.distance;
                onEdge = { edge: edge.id, t: p.t, at: p.at };
            }
        }
        return onEdge;
    }

    /** Split an edge at `t` (0–1 along a→b) with a new node, or use its end when that close; returns the node. */
    splitEdge(id: number, t: number): number {
        const edge = this.edges.get(id)!;
        const a = this.node(edge.a);
        const b = this.node(edge.b);
        // Right at an end of the edge, that node is the junction.
        const length = this.edgeLength(edge);
        const end = t * length < MIN_EDGE ? a : (1 - t) * length < MIN_EDGE ? b : null;
        if (end) {
            end.curve = false;
            return end.id;
        }
        const node = this.addNode(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
        this.edges.delete(id);
        this.addEdge(edge.a, node, edge.type, edge.road);
        this.addEdge(node, edge.b, edge.type, edge.road);
        return node;
    }

    /**
     * Add a road through `points`. Each point joins an existing node or edge within the road's width;
     * where the new road crosses an existing one, or itself, there is a junction. Points whose index is in
     * `curve` only shape the road between the others: they are used as they are, without joining anything.
     * With `bridge` it is one, from its first point to its last.
     * Returns the road's id, or 0 when fewer than two distinct points remain.
     */
    addRoad(points: readonly Point2[], type: RoadType, curve: ReadonlySet<number> = new Set(), bridge?: Bridge): number {
        const radius = ROAD_TYPES[type].width;
        const road = this.nextId++;
        // Nodes for the drawn points, joined to the network where close.
        // Every joining point goes first, so none joins the points of the road's own curves.
        const joined = points.map(([x, z], i) => (curve.has(i) ? 0 : this.join(x, z, radius)));
        const path: number[] = [];
        for (const [i, [x, z]] of points.entries()) {
            const node = joined[i] || this.addNode(x, z, true);
            if (path[path.length - 1] !== node) path.push(node);
        }
        if (path.length < 2) {
            for (const node of path) if (this.edgesAt(node).length === 0) this.nodes.delete(node);
            return 0;
        }
        for (let i = 0; i + 1 < path.length; i++) {
            const existing = [...this.edges.values()];
            // Junctions where this segment crosses existing edges, in order along it.
            const a = this.node(path[i]!);
            const b = this.node(path[i + 1]!);
            const crossings: { s: number; node: number }[] = [];
            for (const edge of existing) {
                if ([edge.a, edge.b].some((n) => n === a.id || n === b.id)) continue;
                const hit = segmentIntersection(a, b, this.node(edge.a), this.node(edge.b));
                if (!hit) continue;
                crossings.push({ s: hit.s, node: this.splitEdge(edge.id, hit.t) });
            }
            crossings.sort((p, q) => p.s - q.s);
            let from = a.id;
            for (const { node } of crossings) {
                if (node !== from && node !== b.id) this.addEdge(from, node, type, road);
                from = node;
            }
            if (from !== b.id) this.addEdge(from, b.id, type, road);
        }
        this.roads.set(road, { id: road, type, points: path.map((n) => [this.node(n).x, this.node(n).z]), ...(bridge && { bridge }) });
        this.version++;
        return road;
    }

    /** Remove a drawn road, and any node no road uses any more. */
    deleteRoad(road: number): void {
        for (const edge of [...this.edges.values()]) if (edge.road === road) this.edges.delete(edge.id);
        for (const node of [...this.nodes.keys()]) if (this.edgesAt(node).length === 0) this.nodes.delete(node);
        this.roads.delete(road);
        this.version++;
    }

    /** Whether a new stretch a→b, itself a bridge or not, would meet a road partway over a bridge. */
    crossesBridge(a: Point2, b: Point2, bridge: boolean): boolean {
        const [from, to] = [{ x: a[0], z: a[1] }, { x: b[0], z: b[1] }];
        for (const edge of this.edges.values()) if ((bridge || this.bridgeOf(edge)) && segmentIntersection(from, to, this.node(edge.a), this.node(edge.b))) return true;
        return false;
    }

    /** The edge whose road surface covers a point, nearest first; null off-road. */
    edgeAt(x: number, z: number): RoadEdge | null {
        let best: RoadEdge | null = null;
        let bestDistance = Infinity;
        for (const edge of this.edges.values()) {
            const { distance } = closestOnSegment(x, z, this.node(edge.a), this.node(edge.b));
            if (distance <= ROAD_TYPES[edge.type].width / 2 && distance < bestDistance) {
                bestDistance = distance;
                best = edge;
            }
        }
        return best;
    }

    /** Distance from a point to the nearest road's edge: negative on the road, positive off it. */
    surfaceDistance(x: number, z: number): number {
        let best = Infinity;
        for (const edge of this.edges.values()) {
            const { distance } = closestOnSegment(x, z, this.node(edge.a), this.node(edge.b));
            best = Math.min(best, distance - ROAD_TYPES[edge.type].width / 2);
        }
        return best;
    }

    private join(x: number, z: number, radius: number): number {
        const snapped = this.snap(x, z, radius);
        if (!snapped) return this.addNode(x, z);
        if ("node" in snapped) return snapped.node;
        return this.splitEdge(snapped.edge, snapped.t);
    }

    private addNode(x: number, z: number, curve = false): number {
        const id = this.nextId++;
        this.nodes.set(id, { id, x, z, curve });
        return id;
    }

    private addEdge(a: number, b: number, type: RoadType, road: number): void {
        const id = this.nextId++;
        this.edges.set(id, { id, a, b, type, road });
    }
}

/** Closest point to (x, z) on segment a→b: its parameter t (0–1), the point and the distance. */
export function closestOnSegment(
    x: number,
    z: number,
    a: { x: number; z: number },
    b: { x: number; z: number },
): { t: number; at: Point2; distance: number } {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0;
    const at: Point2 = [a.x + dx * t, a.z + dz * t];
    return { t, at, distance: Math.hypot(x - at[0], z - at[1]) };
}

/** Where segments a→b and c→d cross strictly inside both: s along a→b, t along c→d; else null. */
export function segmentIntersection(
    a: { x: number; z: number },
    b: { x: number; z: number },
    c: { x: number; z: number },
    d: { x: number; z: number },
): { s: number; t: number } | null {
    const rx = b.x - a.x;
    const rz = b.z - a.z;
    const qx = d.x - c.x;
    const qz = d.z - c.z;
    const denominator = rx * qz - rz * qx;
    if (Math.abs(denominator) < 1e-9) return null;
    const s = ((c.x - a.x) * qz - (c.z - a.z) * qx) / denominator;
    const t = ((c.x - a.x) * rz - (c.z - a.z) * rx) / denominator;
    const e = 1e-6;
    return s > e && s < 1 - e && t > e && t < 1 - e ? { s, t } : null;
}

/** Cells (1 m) from a road's edge the distance grid reaches, for the verge and soft edges. */
const REACH = ROAD_FAR;

/** Lower the distances stored around one straight piece of road to it. `only` limits it to those pages. */
function drawPiece(grid: RoadGrid, a: Point2, b: Point2, type: RoadType, only?: ReadonlySet<Page<Uint8Array<ArrayBuffer>>>): void {
    const { width, surface } = ROAD_TYPES[type];
    const half = width / 2;
    const channel = surface === "asphalt" ? 0 : 1;
    const from = { x: a[0], z: a[1] };
    const to = { x: b[0], z: b[1] };
    const reach = half + REACH;
    const last = grid.size - 1;
    const page = (v: number) => Math.max(0, Math.min(last, grid.cell(v))) >> 6;
    for (let pz = page(Math.min(a[1], b[1]) - reach); pz <= page(Math.max(a[1], b[1]) + reach); pz++)
        for (let px = page(Math.min(a[0], b[0]) - reach); px <= page(Math.max(a[0], b[0]) + reach); px++) {
            // A long diagonal road passes few of the pages in its bounds.
            const middle = closestOnSegment(grid.center(px * PAGE) + PAGE / 2, grid.center(pz * PAGE) + PAGE / 2, from, to);
            if (middle.distance > reach + PAGE * Math.SQRT1_2 + 1) continue;
            const found = only ? grid.pageAt(px, pz) : grid.ensure(px, pz);
            if (!found || (only && !only.has(found))) continue;
            for (let j = 0; j < PAGE; j++) {
                const z = grid.center(pz * PAGE + j);
                for (let i = 0; i < PAGE; i++) {
                    const k = (j * PAGE + i) * 2 + channel;
                    const x = grid.center(px * PAGE + i);
                    const d = encodeRoad(closestOnSegment(x, z, from, to).distance - half);
                    if (d < found.data[k]!) found.data[k] = d;
                }
            }
            grid.touch(found);
        }
}

/** Draw a road into the distance grid the terrain shows roads from (see encodeRoad). */
export function drawRoad(grid: RoadGrid, road: Road, only?: ReadonlySet<Page<Uint8Array<ArrayBuffer>>>): void {
    // A bridge is above the ground (see ./bridges).
    if (road.bridge) return;
    for (let i = 0; i + 1 < road.points.length; i++) drawPiece(grid, road.points[i]!, road.points[i + 1]!, road.type, only);
}

/** Take a road out of the distance grid; `rest` are the roads that stay. */
export function eraseRoad(grid: RoadGrid, road: Road, rest: Iterable<Road>): void {
    const reach = ROAD_TYPES[road.type].width / 2 + REACH;
    const last = grid.size - 1;
    const page = (v: number) => Math.max(0, Math.min(last, grid.cell(v))) >> 6;
    const touched = new Set<Page<Uint8Array<ArrayBuffer>>>();
    for (let i = 0; i + 1 < road.points.length; i++) {
        const [a, b] = [road.points[i]!, road.points[i + 1]!];
        for (let pz = page(Math.min(a[1], b[1]) - reach); pz <= page(Math.max(a[1], b[1]) + reach); pz++)
            for (let px = page(Math.min(a[0], b[0]) - reach); px <= page(Math.max(a[0], b[0]) + reach); px++) {
                const found = grid.pageAt(px, pz);
                if (found) touched.add(found);
            }
    }
    const far = encodeRoad(ROAD_FAR);
    for (const found of touched) {
        found.data.fill(far);
        grid.touch(found);
    }
    for (const other of rest) drawRoad(grid, other, touched);
    for (const found of touched) if (found.data.every((v) => v === far)) grid.remove(found);
}

/** The closest pair of points between segments a→b and c→d, and their distance. */
export function closestBetweenSegments(
    a: { x: number; z: number },
    b: { x: number; z: number },
    c: { x: number; z: number },
    d: { x: number; z: number },
): { onAB: Point2; onCD: Point2; distance: number } {
    const cross = segmentIntersection(a, b, c, d);
    if (cross) {
        const at: Point2 = [a.x + (b.x - a.x) * cross.s, a.z + (b.z - a.z) * cross.s];
        return { onAB: at, onCD: at, distance: 0 };
    }
    let best = { onAB: [a.x, a.z] as Point2, onCD: [c.x, c.z] as Point2, distance: Infinity };
    for (const p of [a, b]) {
        const near = closestOnSegment(p.x, p.z, c, d);
        if (near.distance < best.distance) best = { onAB: [p.x, p.z], onCD: near.at, distance: near.distance };
    }
    for (const p of [c, d]) {
        const near = closestOnSegment(p.x, p.z, a, b);
        if (near.distance < best.distance) best = { onAB: near.at, onCD: [p.x, p.z], distance: near.distance };
    }
    return best;
}

/** The point on a closed polygon's boundary nearest to (x, z). */
export function closestOnPolygon(x: number, z: number, polygon: readonly Point2[]): { at: Point2; distance: number } {
    let best = { at: polygon[0] ?? ([x, z] as Point2), distance: Infinity };
    for (let i = 0; i < polygon.length; i++) {
        const [ax, az] = polygon[i]!;
        const [bx, bz] = polygon[(i + 1) % polygon.length]!;
        const near = closestOnSegment(x, z, { x: ax, z: az }, { x: bx, z: bz });
        if (near.distance < best.distance) best = { at: near.at, distance: near.distance };
    }
    return best;
}

/**
 * The outline of a road `width` m wide along `points`, as a closed loop (first point repeated at the end):
 * the edge on each side, rounded on the outside of bends and at both ends, as the terrain draws it.
 * A single point gives a circle the road's width.
 */
export function roadOutline(points: readonly Point2[], width: number): Point2[] {
    const r = width / 2;
    const path: Point2[] = [];
    for (const p of points) {
        const last = path[path.length - 1];
        if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-3) path.push(p);
    }
    const arc = (c: Point2, from: number, sweep: number, out: Point2[]) => {
        const steps = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 10)));
        for (let s = 0; s <= steps; s++) {
            const a = from + (sweep * s) / steps;
            out.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
        }
    };
    if (path.length === 0) return [];
    if (path.length === 1) {
        const circle: Point2[] = [];
        arc(path[0]!, 0, Math.PI * 2, circle);
        return circle;
    }
    const n = path.length;
    const dirs: Point2[] = [];
    for (let i = 0; i + 1 < n; i++) {
        const dx = path[i + 1]![0] - path[i]![0];
        const dz = path[i + 1]![1] - path[i]![1];
        const l = Math.hypot(dx, dz);
        dirs.push([dx / l, dz / l]);
    }
    const normal = (d: Point2): Point2 => [-d[1], d[0]];
    const angle = (v: Point2) => Math.atan2(v[1], v[0]);
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    // One side of the road, from the start to the end: s = +1 left of travel, -1 right.
    const side = (s: number): Point2[] => {
        const out: Point2[] = [];
        const n0 = normal(dirs[0]!);
        out.push([path[0]![0] + s * r * n0[0], path[0]![1] + s * r * n0[1]]);
        for (let i = 1; i + 1 < n; i++) {
            const d1 = dirs[i - 1]!;
            const d2 = dirs[i]!;
            const n1 = normal(d1);
            const n2 = normal(d2);
            const p = path[i]!;
            const cross = d1[0] * d2[1] - d1[1] * d2[0];
            const dot = n1[0] * n2[0] + n1[1] * n2[1];
            if (s * cross < 0) {
                // Outside of the bend: round.
                const from = angle([s * n1[0], s * n1[1]]);
                arc(p, from, wrap(angle([s * n2[0], s * n2[1]]) - from), out);
            } else if (1 + dot > 0.05) {
                // Inside: where the two edges meet.
                const k = (s * r) / (1 + dot);
                out.push([p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k]);
            } else {
                out.push([p[0] + s * r * n1[0], p[1] + s * r * n1[1]], [p[0] + s * r * n2[0], p[1] + s * r * n2[1]]);
            }
        }
        const nn = normal(dirs[n - 2]!);
        out.push([path[n - 1]![0] + s * r * nn[0], path[n - 1]![1] + s * r * nn[1]]);
        return out;
    };
    const outline: Point2[] = side(1);
    // End cap: from the left edge round the front to the right edge.
    const endLeft = angle(normal(dirs[n - 2]!));
    arc(path[n - 1]!, endLeft, -Math.PI, outline);
    outline.push(...side(-1).reverse());
    // Start cap: from the right edge round the back to the left edge.
    const n0 = normal(dirs[0]!);
    arc(path[0]!, angle([-n0[0], -n0[1]]), -Math.PI, outline);
    return outline;
}
