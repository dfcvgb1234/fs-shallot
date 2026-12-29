import type { World } from "@dylanebert/shallot";
import { Roads, route } from "../roads";
import { avoidBuildings, type Obstacle, Structures } from "../structures";
import { heightAt, Terrain } from "../terrain";
import type { Harvester, Header, HeaderWagon, Waypoint } from "../vehicles";
import type { Departure, Lane } from "./field-work";
import { type Point2, pointInPolygon, signedArea } from "./geometry";
import { type Field, fieldAt } from ".";

/**
 * Where a combine leaves the wagon of its header beside a field, and how it drives there: onto the spot, round to the
 * wagon's side to take the header, back there to lay it down again, and round to the front to hitch the wagon on.
 */

/** A wagon standing at a field, or where it is to stand. */
export interface WagonStand {
    wagon: HeaderWagon;
    combine: Harvester;
    header: Header;
    /** the wagon's middle, and its heading */
    at: Point2;
    heading: number;
}

/** m/s round the wagon */
const SLOW = 3;
/** Radius of the turns beside it. */
const TURN = 9;
/** Meters straight on at its side, to bring a header up square and to back clear with it. */
const SQUARE = 8;
/** Meters straight on before it stops, for the wagon to come into line. */
const RUN_UP = 30;
/** Meters ahead of it from which the combine backs onto its drawbar, and drives off with it. */
const AHEAD = 20;

/** Meters from the wagon's middle ahead to the combine's, with the wagon on. */
const hitchedAt = ({ wagon, combine }: WagonStand) => combine.reachTo(wagon);
/** Meters from the wagon's middle to its right to the combine's, with the header between them. */
const besideAt = ({ wagon, combine, header }: WagonStand) => combine.reachUp(header) - wagon.cradle[0];

/** A point `right` of the wagon and `ahead` of it, in the world. */
function placeAt({ at, heading }: Pick<WagonStand, "at" | "heading">, right: number, ahead: number): Point2 {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    return [at[0] - right * cos + ahead * sin, at[1] + right * sin + ahead * cos];
}

/** How far a point is to the wagon's right and ahead of it. */
function seenFrom({ at, heading }: WagonStand, [x, z]: Point2): Point2 {
    const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
    return [-(x - at[0]) * cos + (z - at[1]) * sin, (x - at[0]) * sin + (z - at[1]) * cos];
}

type Leg = readonly [right: number, ahead: number];
const legs = (stand: WagonStand, points: readonly Leg[], why: string, reverse = false): Waypoint[] =>
    points.map(([right, ahead]) => {
        const [x, z] = placeAt(stand, right, ahead);
        return { x, z, maxSpeed: SLOW, why, ...(reverse ? { reverse } : {}) };
    });

/** The quarter turn between driving along the wagon, `side` 1 ahead of its middle or −1 behind it, and square to it; from the square end. */
function quarter(square: number, side: number): Leg[] {
    return Array.from({ length: 6 }, (_, i) => {
        const angle = ((i + 1) / 6) * (Math.PI / 2);
        return [square + Math.sin(angle) * TURN, side * (1 - Math.cos(angle)) * TURN] as const;
    });
}

/** The wagon as something to find a way round, with room for a header on the front of the combine. */
function obstacle(stand: WagonStand): Obstacle {
    const [width, depth] = [11, stand.header.width + 8];
    return {
        position: stand.at,
        width,
        depth,
        name: "the header's wagon",
        label: "",
        toLocal: (x, z) => {
            const [right, ahead] = seenFrom(stand, [x, z]);
            return [-right, ahead];
        },
        toWorld: (x, z) => placeAt(stand, -x, z),
        contains: (x, z, margin = 0) => {
            const [right, ahead] = seenFrom(stand, [x, z]);
            return Math.abs(right) <= width / 2 + margin && Math.abs(ahead) <= depth / 2 + margin;
        },
    };
}

const clearOf = (world: World, stand: WagonStand, from: Point2, path: readonly Waypoint[]) => avoidBuildings([...world.resource(Structures).list, obstacle(stand)], from, path);

/** From anywhere with the wagon on to where it is to stand, straight on at the end so that it comes into line. */
export function towTo(world: World, stand: WagonStand, { from, exit }: Departure, field: Field): Waypoint[] {
    const stop = hitchedAt(stand);
    const line = placeAt(stand, 0, stop - RUN_UP);
    return avoidBuildings(world.resource(Structures).list, stand.combine.position, [
        ...exit,
        ...route(world.resource(Roads).graph, from, line, stand.combine.topSpeed, { preferRoads: true, arrive: `Reach ${field.name}` }),
        ...legs(stand, [[0, stop]], "Pull forward until the wagon is straight"),
    ]);
}

/** From in front of the wagon that was just taken off, round to its right and up to the header. */
export function roundToHeader(stand: WagonStand): Waypoint[] {
    const [front, beside] = [hitchedAt(stand), besideAt(stand)];
    const square = beside + SQUARE;
    const out = square + TURN;
    // It may not stand quite in line with the wagon.
    const [x, z] = stand.combine.toWorld(0, 4);
    return [
        { x, z, maxSpeed: SLOW, why: "Pull clear of the wagon" },
        ...legs(stand, [[5, front + 9], [out - 5, front + 9], [out, front + 4]], "Go round the wagon"),
        ...legs(stand, [...quarter(square, 1)].reverse(), "Turn to the header"),
        ...legs(stand, [[square, 0], [beside, 0]], "Drive up to the header"),
    ];
}

/** Back clear of the wagon and round, to end up facing the way of `toward`. */
function backAway(stand: WagonStand, side: number, why: string): Waypoint[] {
    const square = besideAt(stand) + SQUARE;
    return legs(stand, [[square, 0], ...quarter(square, -side)], why, true);
}

/** Setting off with the header, from beside the wagon, for the lane that starts at `toward`. */
export function leaveWagon(stand: WagonStand, toward: Point2): Departure {
    const exit = backAway(stand, seenFrom(stand, toward)[1] >= 0 ? 1 : -1, "Back away from the wagon");
    const { x, z } = exit[exit.length - 1]!;
    return { from: [x, z], exit };
}

/** Over open ground from the wagon to a point on the field, or from there back. */
export function overField(world: World, stand: WagonStand, { from, exit }: Departure, to: Waypoint): Waypoint[] {
    return [...exit, ...clearOf(world, stand, from, [to])];
}

/** From anywhere on the field back to the wagon, square to its right, with the header over its cradle. */
export function backToWagon(world: World, stand: WagonStand, from: Point2): Waypoint[] {
    const beside = besideAt(stand);
    const square = beside + SQUARE;
    const side = seenFrom(stand, from)[1] >= 0 ? 1 : -1;
    const [first, ...turn] = [[square + TURN, side * (TURN + 5)] as Leg, ...[...quarter(square, side)].reverse()];
    return [
        ...clearOf(world, stand, from, legs(stand, [first!], "Return to the header's wagon").map((point) => ({ ...point, maxSpeed: undefined }))),
        ...legs(stand, turn, "Turn to the wagon"),
        ...legs(stand, [[square, 0], [beside, 0]], "Bring the header over the wagon"),
    ];
}

/** From beside the wagon, without the header, round to its front and back onto the drawbar. */
export function roundToHitch(stand: WagonStand): Waypoint[] {
    const front = hitchedAt(stand);
    const out = besideAt(stand) + SQUARE + TURN;
    return [
        ...backAway(stand, 1, "Back away from the wagon"),
        ...legs(stand, [[out, front - 4], [4, front + AHEAD - 6], [0, front + AHEAD]], "Go round to the front of the wagon"),
        ...legs(stand, [[0, front]], "Back up to the wagon", true),
    ];
}

/** Setting off with the wagon on. */
export function pullAway(stand: WagonStand): Departure {
    const from = placeAt(stand, 0, hitchedAt(stand) + AHEAD);
    return { from, exit: [{ x: from[0], z: from[1], maxSpeed: SLOW, why: "Pull out with the wagon" }] };
}

/** Meters along a field's outline between the places looked at for a wagon, and how far from where the work starts. */
const EVERY = 8;
const WITHIN = 130;
/** Meters from the outline that a wagon may stand: beside it, beyond where the lanes' ends reach, or if need be on the field. */
const OFFSETS = [3.5, 16, -4];

/** What is in the way at a place, as meters that driving further for a better one may cost. */
const HINDERS = { map: 400, building: 150, road: 60, field: 20, own: 3 };

/** Where the wagon and the combine come, to its right and ahead: under the wagon, and driven over. */
const UNDER: readonly Leg[] = [[-2, -6], [0, -6], [2, -6], [-2, 0], [0, 0], [2, 0], [-2, 6], [0, 6], [2, 6]];
const OVER: readonly Leg[] = [[0, -18], [0, 14], [0, 24], [0, 34], [8, 0], [14, 0], [14, 22], [22, 10], [22, -9], [22, 20], [10, 28]];

/** How much is in the way of a wagon that stands somewhere, and of the combine round it. */
function hindrance(world: World, field: Field, at: Point2, heading: number): number {
    const map = world.resource(Terrain).map;
    const { graph } = world.resource(Roads);
    const buildings = world.resource(Structures).list;
    const half = map ? map.settings.size / 2 - 4 : Infinity;
    const cost = (leg: Leg, room: number): number => {
        const [x, z] = placeAt({ at, heading }, ...leg);
        if (Math.abs(x) > half || Math.abs(z) > half || (map && heightAt(map, x, z) < 0.1)) return HINDERS.map;
        if (buildings.some((s) => s.contains(x, z, room))) return HINDERS.building;
        if (graph.surfaceDistance(x, z) < room - 1) return HINDERS.road;
        const on = fieldAt(world, x, z);
        return !on ? 0 : on === field ? HINDERS.own : HINDERS.field;
    };
    return UNDER.reduce((sum, leg) => sum + cost(leg, 2), 0) + OVER.reduce((sum, leg) => sum + cost(leg, 3) / 2, 0);
}

/** Meters from a point to a lane, driven `past` further at both ends. */
function fromLane([x, z]: Point2, { start, end }: Lane, past: number): number {
    const length = Math.hypot(end[0] - start[0], end[1] - start[1]) || 1;
    const [ax, az] = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
    const along = (x - start[0]) * ax + (z - start[1]) * az;
    return Math.hypot(Math.max(0, -past - along, along - length - past), (x - start[0]) * az - (z - start[1]) * ax);
}

/**
 * The best place at a field for the wagon of a combine that is to work `lanes`, coming from `from`: near the first
 * of them, along the outline, with room round it, and clear of roads, buildings, the lanes and the wagons in `others`.
 * There always is one, if it has to be on the field.
 */
export function wagonSpot(world: World, field: Field, combine: Harvester, header: Header, lanes: readonly Lane[], from: Point2, others: readonly Point2[]): WagonStand {
    const { points } = field;
    const start = lanes[0]!.start;
    const outward = signedArea(points) > 0 ? 1 : -1;
    const wide = header.cuttingWidth / 2 + header.length / 2;
    const reach = combine.reachWith(header) / 2;
    const spots: { at: Point2; heading: number; cost: number }[] = [];
    points.forEach(([ax, az], i) => {
        const [bx, bz] = points[(i + 1) % points.length]!;
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 1e-6) return;
        const [dx, dz] = [(bx - ax) / length, (bz - az) / length];
        const count = Math.max(1, Math.floor(length / EVERY));
        for (let k = 0; k < count; k++)
            for (const offset of OFFSETS) {
                const along = ((k + 0.5) / count) * length;
                let [nx, nz] = [dz * outward, -dx * outward];
                if (pointInPolygon(ax + dx * along + nx * 0.5, az + dz * along + nz * 0.5, points)) [nx, nz] = [-nx, -nz];
                const at: Point2 = [ax + dx * along + nx * offset, az + dz * along + nz * offset];
                const off = Math.hypot(at[0] - start[0], at[1] - start[1]);
                let cost = off + (offset < 0 ? 40 : 0);
                // Not under the header as it goes to and fro.
                const ends = [-1, 0, 1].map((e): Point2 => [at[0] + (dx * e * header.width) / 2, at[1] + (dz * e * header.width) / 2]);
                if (offset > 0 && lanes.some((lane) => ends.some((p) => fromLane(p, lane, reach) < wide))) cost += 80;
                cost += others.filter((other) => Math.hypot(other[0] - at[0], other[1] - at[1]) < 35).length * 100;
                for (const way of [1, -1]) {
                    const heading = Math.atan2(dx * way, dz * way);
                    const line = placeAt({ at, heading }, 0, -RUN_UP + 10);
                    const [cx, cz] = [line[0] - from[0], line[1] - from[1]];
                    // Turning sharply into line takes it longer, and more room.
                    const turn = 1 - (cx * dx + cz * dz) * way / (Math.hypot(cx, cz) || 1);
                    spots.push({ at, heading, cost: cost + 15 * turn });
                }
            }
    });
    // A long outline has many: those far off only count if there are no others.
    spots.sort((a, b) => a.cost - b.cost);
    let best: (typeof spots)[number] | null = null;
    let least = Infinity;
    for (const spot of spots) {
        if (spot.cost >= least || (best && spot.cost > spots[0]!.cost + WITHIN)) break;
        const cost = spot.cost + hindrance(world, field, spot.at, spot.heading);
        if (cost < least) [best, least] = [spot, cost];
    }
    return { wagon: header.wagon, combine, header, at: best!.at, heading: best!.heading };
}
