import { BARRIER_TYPES, type Barrier } from "../barriers/pieces";
import { bounds, type Point2, pointInPolygon } from "../fields/geometry";
import { ROAD_TYPES, type RoadGraph } from "../roads/graph";
import type { Structure } from "../structures/structure";
import type { PlantKind } from "./placement";

/** Meters kept clear past the edge of a field, a road and a building, so crowns and trunks stay off them. */
const MARGINS: Record<PlantKind, { field: number; area: number; road: number; building: number; barrier: number }> = {
    tree: { field: 4, area: 3, road: 3, building: 5, barrier: 3 },
    bush: { field: 1.2, area: 1.2, road: 1.2, building: 2, barrier: 1.2 },
};
const WIDEST_MARGIN = 5;

type Box = [minX: number, minZ: number, maxX: number, maxZ: number];
type Blocker = (x: number, z: number, kind: PlantKind) => boolean;

function segmentDistance(x: number, z: number, a: Point2, b: Point2): number {
    const [ux, uz] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ux + (z - a[1]) * uz) / (ux * ux + uz * uz || 1)));
    return Math.hypot(x - a[0] - ux * t, z - a[1] - uz * t);
}

const outlineDistance = (x: number, z: number, points: readonly Point2[]) =>
    Math.min(...points.map((p, i) => segmentDistance(x, z, p, points[(i + 1) % points.length]!)));

/** Everything built that keeps plants from growing, with the area each can reach, so a map can hold hundreds. */
export class Obstacles {
    private readonly list: { box: Box; blocks: Blocker }[] = [];

    constructor(
        fields: readonly { points: readonly Point2[] }[],
        roads: RoadGraph,
        structures: readonly Structure[],
        areas: readonly { points: readonly Point2[] }[] = [],
        barriers: readonly Pick<Barrier, "type" | "points">[] = [],
    ) {
        const add = (points: readonly Point2[], reach: number, blocks: Blocker) => {
            const [x0, z0, x1, z1] = bounds(points);
            const r = reach + WIDEST_MARGIN;
            this.list.push({ box: [x0 - r, z0 - r, x1 + r, z1 + r], blocks });
        };
        const shapes = (list: readonly { points: readonly Point2[] }[], margin: "field" | "area") => {
            for (const { points } of list)
                add(points, 0, (x, z, kind) => pointInPolygon(x, z, points) || outlineDistance(x, z, points) < MARGINS[kind][margin]);
        };
        shapes(fields, "field");
        shapes(areas, "area");
        for (const { type, points } of barriers)
            for (let i = 0; i + 1 < points.length; i++) {
                const [from, to] = [points[i]!, points[i + 1]!];
                const half = BARRIER_TYPES[type].width / 2;
                add([from, to], half, (x, z, kind) => segmentDistance(x, z, from, to) - half < MARGINS[kind].barrier);
            }
        for (const edge of roads.edges.values()) {
            const a = roads.node(edge.a);
            const b = roads.node(edge.b);
            const [from, to]: [Point2, Point2] = [[a.x, a.z], [b.x, b.z]];
            const half = ROAD_TYPES[edge.type].width / 2;
            add([from, to], half, (x, z, kind) => segmentDistance(x, z, from, to) - half < MARGINS[kind].road);
        }
        for (const s of structures)
            add([s.position], Math.hypot(s.width, s.depth) / 2 + s.yard, (x, z, kind) => {
                const margin = MARGINS[kind].building;
                return s.contains(x, z, margin) || s.inYard(x, z, margin);
            });
    }

    /** A test for ground points within a box, or null when nothing is built near it. */
    within([x0, z0, x1, z1]: Box): Blocker | null {
        const near = this.list.filter(({ box }) => box[0] <= x1 && box[2] >= x0 && box[1] <= z1 && box[3] >= z0);
        return near.length > 0 ? (x, z, kind) => near.some((o) => o.blocks(x, z, kind)) : null;
    }
}
