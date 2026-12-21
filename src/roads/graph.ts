import type { Point2 } from "../fields/geometry";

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
}

/** A straight piece of road between two nodes. `road` is the drawn road it belongs to. */
export interface RoadEdge {
    id: number;
    a: number;
    b: number;
    type: RoadType;
    road: number;
}

/** One road as the player drew it: its type and its points (for display and deletion). */
export interface Road {
    id: number;
    type: RoadType;
    points: Point2[];
}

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

    node(id: number): RoadNode {
        return this.nodes.get(id)!;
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
            const p = closestOnSegment(x, z, this.node(edge.a), this.node(edge.b));
            if (p.distance <= bestDistance) {
                bestDistance = p.distance;
                onEdge = { edge: edge.id, t: p.t, at: p.at };
            }
        }
        return onEdge;
    }

    /** Split an edge at `t` (0–1 along a→b) with a new node; returns the node. */
    splitEdge(id: number, t: number): number {
        const edge = this.edges.get(id)!;
        const a = this.node(edge.a);
        const b = this.node(edge.b);
        const node = this.addNode(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
        this.edges.delete(id);
        this.addEdge(edge.a, node, edge.type, edge.road);
        this.addEdge(node, edge.b, edge.type, edge.road);
        return node;
    }

    /**
     * Add a road through `points`. Each point joins an existing node or edge within the road's width;
     * where the new road crosses an existing one, both get a junction. Returns the road's id, or 0 when
     * fewer than two distinct points remain.
     */
    addRoad(points: readonly Point2[], type: RoadType): number {
        const radius = ROAD_TYPES[type].width;
        const road = this.nextId++;
        // Nodes for the drawn points, joined to the network where close.
        const path: number[] = [];
        for (const [x, z] of points) {
            const node = this.join(x, z, radius);
            if (path[path.length - 1] !== node) path.push(node);
        }
        if (path.length < 2) {
            for (const node of path) if (this.edgesAt(node).length === 0) this.nodes.delete(node);
            return 0;
        }
        for (let i = 0; i + 1 < path.length; i++) {
            const existing = [...this.edges.values()].filter((e) => e.road !== road);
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
                if (node !== from) this.addEdge(from, node, type, road);
                from = node;
            }
            if (from !== b.id) this.addEdge(from, b.id, type, road);
        }
        this.roads.set(road, { id: road, type, points: path.map((n) => [this.node(n).x, this.node(n).z]) });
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

    private addNode(x: number, z: number): number {
        const id = this.nextId++;
        this.nodes.set(id, { id, x, z });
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

/**
 * Signed distance from each texel center of a `cells`+1 square grid over a `size` m map to the nearest
 * road edge, one channel per surface: [asphalt, dirt] interleaved. Negative on the road; capped at `cap`.
 */
export function roadDistanceField(graph: RoadGraph, size: number, cells: number, cap = 8): Float32Array {
    const n = cells + 1;
    const field = new Float32Array(n * n * 2).fill(cap);
    const cell = size / cells;
    for (const edge of graph.edges.values()) {
        const spec = ROAD_TYPES[edge.type];
        const half = spec.width / 2;
        const channel = spec.surface === "asphalt" ? 0 : 1;
        const a = graph.node(edge.a);
        const b = graph.node(edge.b);
        const reach = half + cap;
        const toIndex = (v: number) => (v + size / 2) / cell;
        const i0 = Math.max(0, Math.floor(toIndex(Math.min(a.x, b.x) - reach)));
        const i1 = Math.min(cells, Math.ceil(toIndex(Math.max(a.x, b.x) + reach)));
        const j0 = Math.max(0, Math.floor(toIndex(Math.min(a.z, b.z) - reach)));
        const j1 = Math.min(cells, Math.ceil(toIndex(Math.max(a.z, b.z) + reach)));
        for (let j = j0; j <= j1; j++) {
            const z = j * cell - size / 2;
            for (let i = i0; i <= i1; i++) {
                const x = i * cell - size / 2;
                const k = (j * n + i) * 2 + channel;
                const d = closestOnSegment(x, z, a, b).distance - half;
                if (d < field[k]!) field[k] = d;
            }
        }
    }
    return field;
}
