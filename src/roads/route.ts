import type { Point2 } from "../fields/geometry";
import type { Waypoint } from "../vehicles/vehicle";
import {
    closestBetweenSegments,
    closestOnPolygon,
    closestOnSegment,
    OFF_ROAD_SPEED,
    ROAD_TYPES,
    type RoadGraph,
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
    for (const node of graph.nodes.values()) points.set(node.id, [node.x, node.z]);
    const links = new Map<number, Link[]>();
    const push = (a: number, b: number, speed: number, cost: number, road: RoadType | null) => {
        if (!links.has(a)) links.set(a, []);
        links.get(a)!.push({ to: b, speed, cost, road });
    };
    const link = (a: number, b: number, road: RoadType | null, both = true) => {
        const speed = road ? ROAD_TYPES[road].speed : OFF_ROAD_SPEED;
        const [ax, az] = points.get(a)!;
        const [bx, bz] = points.get(b)!;
        const length = Math.hypot(bx - ax, bz - az);
        push(a, b, speed, (length / speed) * (road ? 1 : penalty), road);
        if (both) link(b, a, road, false);
    };
    for (const edge of graph.edges.values()) link(edge.a, edge.b, edge.type);
    let next = -3;
    const add = (point: Point2) => {
        const id = next--;
        points.set(id, point);
        return id;
    };
    // The goal: `to`, or the edge of `area`, reached through a point of its own (GOAL is then only a sink).
    const finish = (id: number, point: Point2) => {
        if (!area) return link(id, GOAL, null, false);
        const edge = add(point);
        link(id, edge, null, false);
        push(edge, GOAL, OFF_ROAD_SPEED, 0, null);
    };
    finish(START, area ? closestOnPolygon(from[0], from[1], area).at : to);

    // Where the start and the goal can join each edge: the nearest point on it, as a virtual node.
    for (const edge of graph.edges.values()) {
        const a = graph.node(edge.a);
        const b = graph.node(edge.b);
        let start = 0;
        const near = closestOnSegment(from[0], from[1], a, b);
        // A bridge is only got onto and off at its ends, except by who is on it already.
        const bridge = graph.bridgeOf(edge) !== undefined;
        if (near.distance <= (bridge ? 1 : ROAD_REACH)) {
            start = add(near.at);
            link(START, start, null, false);
            link(start, edge.a, edge.type, false);
            link(start, edge.b, edge.type, false);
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
            link(edge.a, goal, edge.type, false);
            link(edge.b, goal, edge.type, false);
            // Start and goal on the same edge: straight along it.
            if (start) link(start, goal, edge.type, false);
        }
    }

    // Dijkstra on travel time (seconds at top speed 1).
    const time = new Map<number, number>([[START, 0]]);
    const previous = new Map<number, { from: number; speed: number; road: RoadType | null }>();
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
        for (const { to: neighbour, speed, cost, road } of links.get(current) ?? []) {
            const t = best + cost;
            if (t < (time.get(neighbour) ?? Infinity)) {
                time.set(neighbour, t);
                previous.set(neighbour, { from: current, speed, road });
                open.add(neighbour);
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
            const [x, z] = points.get(id)!;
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
