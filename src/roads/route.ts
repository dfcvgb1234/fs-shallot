import type { Point2 } from "../fields/geometry";
import type { Waypoint } from "../vehicles/vehicle";
import { closestOnSegment, OFF_ROAD_SPEED, ROAD_TYPES, type RoadGraph } from "./graph";

/** How far from a road a vehicle will drive off-road to reach it, in meters. */
export const ROAD_REACH = 200;

interface Link {
    to: number;
    /** meters */
    length: number;
    /** share of top speed */
    speed: number;
}

/**
 * The quickest way from `from` to `to` for a vehicle with `topSpeed`: across country, or to a nearby road,
 * along the network, and off it again. Each leg's time is its length over its speed (`ROAD_TYPES` speeds
 * on roads, `OFF_ROAD_SPEED` off them), so a road is taken only when it saves time. Returns the waypoints
 * after `from`, each with the speed allowed on the segment ending there.
 */
export function route(graph: RoadGraph, from: Point2, to: Point2, topSpeed: number): Waypoint[] {
    const START = -1;
    const GOAL = -2;
    const points = new Map<number, Point2>([
        [START, from],
        [GOAL, to],
    ]);
    for (const node of graph.nodes.values()) points.set(node.id, [node.x, node.z]);
    const links = new Map<number, Link[]>();
    const link = (a: number, b: number, speed: number, both = true) => {
        const [ax, az] = points.get(a)!;
        const [bx, bz] = points.get(b)!;
        const length = Math.hypot(bx - ax, bz - az);
        if (!links.has(a)) links.set(a, []);
        links.get(a)!.push({ to: b, length, speed });
        if (both) link(b, a, speed, false);
    };
    for (const edge of graph.edges.values()) link(edge.a, edge.b, ROAD_TYPES[edge.type].speed);
    link(START, GOAL, OFF_ROAD_SPEED, false);

    // Where the start and the goal can join each edge: the nearest point on it, as a virtual node.
    let next = -3;
    for (const edge of graph.edges.values()) {
        const a = graph.node(edge.a);
        const b = graph.node(edge.b);
        const speed = ROAD_TYPES[edge.type].speed;
        const entry: { start?: [number, number]; goal?: [number, number] } = {};
        for (const [end, point] of [
            ["start", from],
            ["goal", to],
        ] as const) {
            const near = closestOnSegment(point[0], point[1], a, b);
            if (near.distance > ROAD_REACH) continue;
            const id = next--;
            points.set(id, near.at);
            entry[end] = [id, near.t];
            if (end === "start") {
                link(START, id, OFF_ROAD_SPEED, false);
                link(id, edge.a, speed, false);
                link(id, edge.b, speed, false);
            } else {
                link(id, GOAL, OFF_ROAD_SPEED, false);
                link(edge.a, id, speed, false);
                link(edge.b, id, speed, false);
            }
        }
        // Start and goal on the same edge: straight along it.
        if (entry.start && entry.goal) link(entry.start[0], entry.goal[0], speed, false);
    }

    // Dijkstra on travel time (seconds at top speed 1).
    const time = new Map<number, number>([[START, 0]]);
    const previous = new Map<number, { from: number; speed: number }>();
    const open = new Set<number>([START]);
    while (open.size > 0) {
        let current = START;
        let best = Infinity;
        for (const id of open) {
            const t = time.get(id)!;
            if (t < best) {
                best = t;
                current = id;
            }
        }
        open.delete(current);
        if (current === GOAL) break;
        for (const { to: neighbour, length, speed } of links.get(current) ?? []) {
            const t = best + length / speed;
            if (t < (time.get(neighbour) ?? Infinity)) {
                time.set(neighbour, t);
                previous.set(neighbour, { from: current, speed });
                open.add(neighbour);
            }
        }
    }

    const waypoints: Waypoint[] = [];
    for (let id = GOAL; id !== START; ) {
        const step = previous.get(id)!;
        const [x, z] = points.get(id)!;
        waypoints.push({ x, z, maxSpeed: step.speed * topSpeed });
        id = step.from;
    }
    waypoints.reverse();
    // Drop legs too short to matter (a join that sits on a node).
    let [px, pz] = from;
    return waypoints.filter((w, i) => {
        const keep = i === waypoints.length - 1 || Math.hypot(w.x - px, w.z - pz) > 0.05;
        if (keep) [px, pz] = [w.x, w.z];
        return keep;
    });
}
