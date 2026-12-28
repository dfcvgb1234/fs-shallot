import type { Point2 } from "../fields/geometry";
import type { Waypoint } from "../vehicles/vehicle";
import {
    closestBetweenSegments,
    closestOnPolygon,
    closestOnSegment,
    OFF_ROAD_SPEED,
    ROAD_TYPES,
    type RoadEdge,
    type RoadGraph,
    type RoadNode,
    type RoadType,
} from "./graph";

/** How far from a road a vehicle will drive off-road to reach it, in meters. */
export const ROAD_REACH = 500;

/**
 * How much more an off-road meter counts than a road meter's time when roads are preferred: a road is
 * used unless it is a detour of more than about this many times the cross-country driving it saves.
 */
export const OFF_ROAD_PENALTY = 20;

export interface RouteOptions {
    /** Keep off-road driving as short as possible: get onto the nearest road, and leave it as late as possible. */
    preferRoads?: boolean;
    /** Drive to the nearest reachable point on this polygon's edge instead of to `to`. */
    area?: readonly Point2[];
    /** What the end of the route is for (`Waypoint.why`). */
    arrive?: string;
}

interface Link {
    to: number;
    /** share of top speed */
    speed: number;
    /** seconds at top speed 1, with any off-road penalty */
    cost: number;
    /** the kind of road it runs along, or null across country */
    road: RoadType | null;
}

/** Meters across a square of the grid that edges are looked up in. */
const SQUARE = 256;

/** A road network ready to be searched: made once for each version of it. */
interface Network {
    version: number;
    nodes: number;
    size: number;
    /** the ways on from each node, along the roads */
    links: Map<number, Link[]>;
    edges: RoadEdge[];
    /** the numbers in `edges` of those that touch each square */
    squares: Map<number, number[]>;
}

const networks = new WeakMap<RoadGraph, Network>();

const square = (i: number, j: number) => i * 65_536 + j;

/** Seconds at top speed 1 from one place to another. */
const costOf = (from: Point2, to: Point2, speed: number, penalty: number) => (Math.hypot(to[0] - from[0], to[1] - from[1]) / speed) * penalty;

function networkOf(graph: RoadGraph): Network {
    const known = networks.get(graph);
    if (known && known.version === graph.version && known.nodes === graph.nodes.size && known.size === graph.edges.size) return known;
    const links = new Map<number, Link[]>();
    const squares = new Map<number, number[]>();
    const edges = [...graph.edges.values()];
    const push = (from: RoadNode, to: RoadNode, road: RoadType) => {
        const { speed } = ROAD_TYPES[road];
        const link = { to: to.id, speed, cost: costOf([from.x, from.z], [to.x, to.z], speed, 1), road };
        const there = links.get(from.id);
        if (there) there.push(link);
        else links.set(from.id, [link]);
    };
    for (const [k, edge] of edges.entries()) {
        const a = graph.node(edge.a);
        const b = graph.node(edge.b);
        push(a, b, edge.type);
        push(b, a, edge.type);
        for (let i = Math.floor(Math.min(a.x, b.x) / SQUARE); i <= Math.floor(Math.max(a.x, b.x) / SQUARE); i++)
            for (let j = Math.floor(Math.min(a.z, b.z) / SQUARE); j <= Math.floor(Math.max(a.z, b.z) / SQUARE); j++) {
                const there = squares.get(square(i, j));
                if (there) there.push(k);
                else squares.set(square(i, j), [k]);
            }
    }
    const network = { version: graph.version, nodes: graph.nodes.size, size: graph.edges.size, links, edges, squares };
    networks.set(graph, network);
    return network;
}

/** The edges that may be within ROAD_REACH of any of these groups of points, in the network's order. */
function edgesNear({ edges, squares }: Network, groups: readonly (readonly Point2[])[]): RoadEdge[] {
    const found = new Set<number>();
    for (const group of groups) {
        const [xs, zs] = [group.map((p) => p[0]), group.map((p) => p[1])];
        const from = (values: number[]) => Math.floor((Math.min(...values) - ROAD_REACH) / SQUARE);
        const to = (values: number[]) => Math.floor((Math.max(...values) + ROAD_REACH) / SQUARE);
        for (let i = from(xs); i <= to(xs); i++) for (let j = from(zs); j <= to(zs); j++) for (const k of squares.get(square(i, j)) ?? []) found.add(k);
    }
    return [...found].sort((a, b) => a - b).map((k) => edges[k]!);
}

/** Places still to go on from, the soonest reached first; of those reached at the same time, the one found first. */
class Queue {
    private readonly heap: { id: number; time: number; order: number }[] = [];
    private readonly orders = new Map<number, number>();

    add(id: number, time: number): void {
        let order = this.orders.get(id);
        if (order === undefined) this.orders.set(id, (order = this.orders.size));
        const { heap } = this;
        const item = { id, time, order };
        let i = heap.length;
        heap.push(item);
        for (; i > 0; ) {
            const parent = (i - 1) >> 1;
            if (!before(item, heap[parent]!)) break;
            heap[i] = heap[parent]!;
            i = parent;
        }
        heap[i] = item;
    }

    take(): { id: number; time: number } | undefined {
        const { heap } = this;
        const first = heap[0];
        const item = heap.pop();
        if (!first || !item || heap.length === 0) return first;
        let i = 0;
        for (;;) {
            let child = 2 * i + 1;
            if (child >= heap.length) break;
            if (child + 1 < heap.length && before(heap[child + 1]!, heap[child]!)) child++;
            if (!before(heap[child]!, item)) break;
            heap[i] = heap[child]!;
            i = child;
        }
        heap[i] = item;
        return first;
    }
}
const before = (a: { time: number; order: number }, b: { time: number; order: number }) => a.time < b.time || (a.time === b.time && a.order < b.order);

/** What a point of a route is for, from the roads its legs in and out run along (`out` undefined at the end). */
function describe(into: RoadType | null, out: RoadType | null | undefined, arrive = "Arrive"): string {
    const name = (road: RoadType) => ROAD_TYPES[road].label.toLowerCase();
    if (out === undefined) return arrive;
    if (!into) return out ? `Get onto the ${name(out)}` : "Cross open ground";
    if (!out) return `Leave the ${name(into)}`;
    return into === out ? `Follow the ${name(into)}` : `Turn onto the ${name(out)}`;
}

/**
 * A way from `from` to `to` for a vehicle with `topSpeed`: across country, or to a nearby road, along the
 * network, and off it again. Each leg's time is its length over its speed (`ROAD_TYPES` speeds on roads,
 * `OFF_ROAD_SPEED` off them), so by default a road is taken only when it saves time; `preferRoads` weighs
 * off-road time by `OFF_ROAD_PENALTY`, so vehicles keep to the roads. With `area`, the route ends at the
 * best point on that polygon's edge (the last waypoint). Returns the waypoints after `from`, each with the
 * speed allowed on the segment ending there.
 */
export function route(
    graph: RoadGraph,
    from: Point2,
    to: Point2,
    topSpeed: number,
    options: RouteOptions = {},
): Waypoint[] {
    const START = -1;
    const GOAL = -2;
    const area = options.area && options.area.length >= 3 ? options.area : null;
    const penalty = options.preferRoads ? OFF_ROAD_PENALTY : 1;
    const points = new Map<number, Point2>([
        [START, from],
        [GOAL, to],
    ]);
    const network = networkOf(graph);
    const place = (id: number): Point2 => {
        const point = points.get(id);
        if (point) return point;
        const { x, z } = graph.node(id);
        return [x, z];
    };
    /** the ways on that this route adds to the network's */
    const links = new Map<number, Link[]>();
    const push = (a: number, b: number, speed: number, cost: number, road: RoadType | null) => {
        if (!links.has(a)) links.set(a, []);
        links.get(a)!.push({ to: b, speed, cost, road });
    };
    const link = (a: number, b: number, road: RoadType | null) => {
        const speed = road ? ROAD_TYPES[road].speed : OFF_ROAD_SPEED;
        push(a, b, speed, costOf(place(a), place(b), speed, road ? 1 : penalty), road);
    };
    let next = -3;
    const add = (point: Point2) => {
        const id = next--;
        points.set(id, point);
        return id;
    };
    // The goal: `to`, or the edge of `area`, reached through a point of its own (GOAL is then only a sink).
    const finish = (id: number, point: Point2) => {
        if (!area) return link(id, GOAL, null);
        const edge = add(point);
        link(id, edge, null);
        push(edge, GOAL, OFF_ROAD_SPEED, 0, null);
    };
    finish(START, area ? closestOnPolygon(from[0], from[1], area).at : to);

    // Where the start and the goal can join each edge: the nearest point on it, as a virtual node.
    for (const edge of edgesNear(network, [[from], area ?? [to]])) {
        const a = graph.node(edge.a);
        const b = graph.node(edge.b);
        let start = 0;
        const near = closestOnSegment(from[0], from[1], a, b);
        // A bridge is only got onto and off at its ends, except by who is on it already.
        const bridge = graph.bridgeOf(edge) !== undefined;
        if (near.distance <= (bridge ? 1 : ROAD_REACH)) {
            start = add(near.at);
            link(START, start, null);
            link(start, edge.a, edge.type);
            link(start, edge.b, edge.type);
        }
        if (bridge) continue;
        // Where to leave this edge for the goal. For an area: the closest pair, and where each corner of the
        // area and each end of the edge come closest, so a road running alongside is left where it first
        // comes near.
        const leaves: { at: Point2; target: Point2; distance: number }[] = [];
        if (area) {
            let best = { at: [a.x, a.z] as Point2, target: [a.x, a.z] as Point2, distance: Infinity };
            for (let i = 0; i < area.length; i++) {
                const [cx, cz] = area[i]!;
                const [dx, dz] = area[(i + 1) % area.length]!;
                const pair = closestBetweenSegments(a, b, { x: cx, z: cz }, { x: dx, z: dz });
                if (pair.distance < best.distance) best = { at: pair.onAB, target: pair.onCD, distance: pair.distance };
                const corner = closestOnSegment(cx, cz, a, b);
                leaves.push({ at: corner.at, target: [cx, cz], distance: corner.distance });
            }
            leaves.push(best);
            for (const end of [a, b]) {
                const near = closestOnPolygon(end.x, end.z, area);
                leaves.push({ at: [end.x, end.z], target: near.at, distance: near.distance });
            }
        } else {
            const near = closestOnSegment(to[0], to[1], a, b);
            leaves.push({ at: near.at, target: to, distance: near.distance });
        }
        for (const leave of leaves) {
            if (leave.distance > ROAD_REACH) continue;
            const goal = add(leave.at);
            finish(goal, leave.target);
            link(edge.a, goal, edge.type);
            link(edge.b, goal, edge.type);
            // Start and goal on the same edge: straight along it.
            if (start) link(start, goal, edge.type);
        }
    }

    // Dijkstra on travel time (seconds at top speed 1).
    const time = new Map<number, number>([[START, 0]]);
    const previous = new Map<number, { from: number; speed: number; road: RoadType | null }>();
    const open = new Queue();
    open.add(START, 0);
    for (let item = open.take(); item && item.id !== GOAL; item = open.take()) {
        const { id: current, time: best } = item;
        // Reached sooner since, and gone on from then.
        if (best > time.get(current)!) continue;
        for (const ways of [network.links.get(current), links.get(current)])
            for (const { to: neighbour, speed, cost, road } of ways ?? []) {
                const t = best + cost;
                if (t < (time.get(neighbour) ?? Infinity)) {
                    time.set(neighbour, t);
                    previous.set(neighbour, { from: current, speed, road });
                    open.add(neighbour, t);
                }
            }
    }

    const waypoints: Waypoint[] = [];
    /** the road of the leg after the one being added */
    let after: RoadType | null | undefined;
    for (let id = GOAL; id !== START; ) {
        const step = previous.get(id)!;
        // With an area, GOAL is only a sink after the edge point.
        if (id !== GOAL || !area) {
            const [x, z] = place(id);
            waypoints.push({ x, z, maxSpeed: step.speed * topSpeed, why: describe(step.road, after, options.arrive) });
        }
        if (id !== GOAL || !area) after = step.road;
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
