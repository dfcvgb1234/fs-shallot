import type { Plugin, World } from "@dylanebert/shallot";
import { CROP, CUT, FIELD_ID, Ground, PAGE, Terrain } from "../terrain";
import { Fields, FieldsPlugin } from ".";
import { center, type Point2 } from "./geometry";
import { closestOnSegment, Roads, route } from "../roads";
import { avoidBuildings, homeBarn, idleVehicle, parkVehicle, Structures, StructuresPlugin } from "../structures";
import { advanceVehicles, type Harvester, VehiclesPlugin, type Waypoint } from "../vehicles";

/** Lanes overlap a little so no strip of wheat is left between passes. */
const LANE_OVERLAP = 0.9;
/** How far past its outline a field is harvested, so the ground cells its edge runs through are all cut. */
const EDGE_MARGIN = 0.75;

/** What lane planning needs to know about a harvester. */
export interface Cutter {
    /** meters cut across in one pass */
    harvestWidth: number;
    /** meters from the back of the harvester to the front of its header */
    reach: number;
}

/**
 * Back-and-forth lanes that cover a field, starting near `start`. Lanes run parallel to the field's longest
 * edge, spaced a little under one cutting width apart. Each lane spans the field's extent across its whole
 * strip, plus half the harvester's reach at both ends so its footprint reaches the field's edges.
 * `margin` grows the covered area past the outline on every side, so nothing is left standing along the edge.
 * Returns the waypoints after `start`.
 */
export function harvestPath(points: readonly Point2[], start: Point2, cutter: Cutter, margin = 0): Point2[] {
    const width = cutter.harvestWidth * LANE_OVERLAP;
    // Lane direction a: the longest edge; b is across the lanes.
    let ax = 1;
    let az = 0;
    let longest = 0;
    for (let i = 0; i < points.length; i++) {
        const p = points[i]!;
        const q = points[(i + 1) % points.length]!;
        const length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (length > longest) {
            longest = length;
            ax = (q[0] - p[0]) / length;
            az = (q[1] - p[1]) / length;
        }
    }
    const bx = -az;
    const bz = ax;
    const local = points.map((p) => [p[0] * ax + p[1] * az, p[0] * bx + p[1] * bz] as const);
    const vs = local.map((p) => p[1]);
    const vMin = Math.min(...vs) - margin;
    const vMax = Math.max(...vs) + margin;
    const span = vMax - vMin;
    const count = Math.max(1, Math.ceil(span / width));
    const step = count > 1 ? (span - width) / (count - 1) : 0;
    const half = Math.min(width, span) / 2;

    /** The polygon's extent along a for the strip v in [lo, hi]: inside vertices plus edge crossings. */
    const extent = (lo: number, hi: number): [number, number] | null => {
        let uMin = Infinity;
        let uMax = -Infinity;
        const take = (u: number) => {
            uMin = Math.min(uMin, u);
            uMax = Math.max(uMax, u);
        };
        for (let i = 0; i < local.length; i++) {
            const [u0, v0] = local[i]!;
            const [u1, v1] = local[(i + 1) % local.length]!;
            if (v0 >= lo && v0 <= hi) take(u0);
            for (const line of [lo, hi]) {
                if ((v0 - line) * (v1 - line) < 0) take(u0 + ((line - v0) / (v1 - v0)) * (u1 - u0));
            }
        }
        return uMin <= uMax ? [uMin, uMax] : null;
    };

    const startU = start[0] * ax + start[1] * az;
    const startV = start[0] * bx + start[1] * bz;
    const lanes: number[] = [];
    for (let i = 0; i < count; i++) lanes.push(count > 1 ? vMin + half + i * step : (vMin + vMax) / 2);
    if (Math.abs(startV - vMax) < Math.abs(startV - vMin)) lanes.reverse();

    const toWorld = (u: number, v: number): Point2 => [u * ax + v * bx, u * az + v * bz];
    const out: Point2[] = [];
    const reach = cutter.reach / 2;
    // The first lane runs away from the end nearer the start.
    let forward: boolean | null = null;
    for (const v of lanes) {
        const range = extent(v - half - margin, v + half + margin);
        if (!range) continue;
        const [u0, u1] = [range[0] - margin - reach, range[1] + margin + reach];
        forward ??= Math.abs(startU - u0) <= Math.abs(startU - u1);
        out.push(forward ? toWorld(u0, v) : toWorld(u1, v), forward ? toWorld(u1, v) : toWorld(u0, v));
        forward = !forward;
    }
    return out;
}

/** A random point on the outline, picked along its length. */
export function randomEdgePoint(points: readonly Point2[], random = Math.random): Point2 {
    const lengths = points.map((p, i) => {
        const q = points[(i + 1) % points.length]!;
        return Math.hypot(q[0] - p[0], q[1] - p[1]);
    });
    let at = random() * lengths.reduce((a, b) => a + b, 0);
    for (let i = 0; i < points.length; i++) {
        const length = lengths[i]!;
        if (at <= length || i === points.length - 1) {
            const p = points[i]!;
            const q = points[(i + 1) % points.length]!;
            const t = length > 0 ? Math.min(1, at / length) : 0;
            return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        }
        at -= length;
    }
    return points[0]!;
}

/** A combine harvesting one field: out of its barn, over the field, and back. */
interface HarvestJob {
    vehicle: Harvester;
    /** path index of the first waypoint on the field, and the one after the last lane */
    workFrom: number;
    workTo: number;
    /** meters of field work, and how much of it is done */
    total: number;
    worked: number;
    done: boolean;
    /** Field.sown when the harvest began */
    sown: number;
}

/** Liters of wheat a square meter yields: about 8 tonnes a hectare. */
export const WHEAT_YIELD = 1;

/** One harvester per field being harvested. What is cut is marked in the ground's cover grid (CUT). */
export const Harvest = {
    create: () => ({
        harvesters: new Map<number, HarvestJob>(),
        fieldsVersion: -1,
        terrainVersion: -1,
    }),
};

export type HarvestStatus =
    | { state: "none" }
    | { state: "travelling" | "harvesting" | "waiting" | "returning" | "done"; progress: number };

/** Whether a field is being or has been harvested, what its combine is doing, and how far along the work is. */
export function harvestStatus(world: World, id: number): HarvestStatus {
    const job = world.resource(Harvest).harvesters.get(id);
    if (!job) return { state: "none" };
    const progress = job.total > 0 ? Math.min(1, job.worked / job.total) : 1;
    const target = job.vehicle.target;
    const state = job.done
        ? "done"
        : job.vehicle.holding
          ? "waiting"
          : target < job.workFrom
          ? "travelling"
          : target < job.workTo
            ? "harvesting"
            : "returning";
    return { state, progress };
}

/** The point on a field's outline nearest a point. */
export function nearestEdgePoint(points: readonly Point2[], to: Point2): Point2 {
    let best: Point2 = points[0]!;
    let bestDistance = Infinity;
    for (let i = 0; i < points.length; i++) {
        const [ax, az] = points[i]!;
        const [bx, bz] = points[(i + 1) % points.length]!;
        const near = closestOnSegment(to[0], to[1], { x: ax, z: az }, { x: bx, z: bz });
        if (near.distance < bestDistance) {
            bestDistance = near.distance;
            best = near.at;
        }
    }
    return best;
}

/** Why a field can't be harvested now, or null. */
export function harvestProblem(world: World, id: number): string | null {
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field?.crop) return "Nothing is planted";
    if (world.resource(Harvest).harvesters.has(id)) return "Already harvesting";
    if (!idleVehicle(world, "harvester", center(field.points))) return "Buy a combine in a vehicle barn";
    return null;
}

/**
 * Send the nearest parked combine to harvest a planted field. It drives out of its bay, along the roads (when
 * they are quicker) to the point of the field nearest its barn, works lanes over the whole field cutting what
 * it drives over, and drives back and reverses into its bay. Returns false when no combine is free.
 */
export function startHarvest(world: World, id: number): boolean {
    const harvest = world.resource(Harvest);
    const field = world.resource(Fields).list.find((f) => f.id === id);
    if (!field || harvestProblem(world, id)) return false;
    const found = idleVehicle(world, "harvester", center(field.points))!;
    const vehicle = found.vehicle as Harvester;
    const { barn, bay } = found;
    const graph = world.resource(Roads).graph;
    const length = vehicle.length;
    const apron = barn.apron(bay, length);
    // Along the roads to where they come closest to the field, then in.
    const approach = route(graph, apron, center(field.points), vehicle.topSpeed, {
        preferRoads: true,
        area: field.points,
        arrive: `Enter ${field.name}`,
    });
    const last = approach[approach.length - 1];
    const entry: Point2 = last ? [last.x, last.z] : nearestEdgePoint(field.points, apron);
    const corners = harvestPath(field.points, entry, vehicle, EDGE_MARGIN);
    const lanes = corners.map(([x, z], i): Waypoint => {
        const lane = `lane ${Math.floor(i / 2) + 1} of ${corners.length / 2}`;
        return { x, z, working: i % 2 === 1, why: i % 2 === 1 ? `Cut ${lane}` : `Turn to the start of ${lane}` };
    });
    const buildings = world.resource(Structures).list;
    const out = avoidBuildings(buildings, vehicle.position, [...barn.leaveBay(bay, length), ...approach]);
    const end = lanes[lanes.length - 1] ?? { x: entry[0], z: entry[1] };
    const back = avoidBuildings(buildings, [end.x, end.z], [
        ...route(graph, [end.x, end.z], apron, vehicle.topSpeed, { preferRoads: true, arrive: "Reach the front of the barn" }),
        ...barn.enterBay(bay, length),
    ]);
    vehicle.drive([...out, ...lanes, ...back]);
    vehicle.task = `Harvesting ${field.name}`;
    const job: HarvestJob = {
        vehicle,
        workFrom: out.length,
        workTo: out.length + lanes.length,
        total: pathLength(entry, lanes),
        worked: 0,
        done: false,
        sown: field.sown,
    };
    vehicle.onMove = (from, to, heading) => {
        // Only field work cuts; the trips there and back don't.
        if (vehicle.target < job.workFrom || vehicle.target >= job.workTo) return;
        job.worked += Math.hypot(to[0] - from[0], to[1] - from[1]);
        const cut = cutSwath(world, id, from, to, heading, vehicle);
        vehicle.grain = Math.min(vehicle.grainTankCapacity, vehicle.grain + cut * WHEAT_YIELD);
    };
    harvest.harvesters.set(id, job);
    world.resource(Fields).version++;
    return true;
}

function pathLength(from: Point2, path: readonly Waypoint[]): number {
    let total = 0;
    let [x, z] = from;
    for (const point of path) {
        total += Math.hypot(point.x - x, point.z - z);
        x = point.x;
        z = point.z;
    }
    return total;
}

/** Mark the cells of field `id` under a harvester's footprint, moving from a to b, as cut. Returns the m² cut. */
export function cutSwath(world: World, id: number, a: Point2, b: Point2, heading: number, cutter: Cutter): number {
    const cover = world.resource(Ground).cover;
    const hx = Math.sin(heading);
    const hz = Math.cos(heading);
    const cx = (a[0] + b[0]) / 2;
    const cz = (a[1] + b[1]) / 2;
    const halfLength = cutter.reach / 2 + Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
    const halfWidth = cutter.harvestWidth / 2;
    const reach = Math.hypot(halfLength, halfWidth);
    const last = cover.size - 1;
    let cut = 0;
    const i0 = Math.max(0, cover.cell(cx - reach));
    const i1 = Math.min(last, cover.cell(cx + reach));
    const j0 = Math.max(0, cover.cell(cz - reach));
    const j1 = Math.min(last, cover.cell(cz + reach));
    for (let j = j0; j <= j1; j++) {
        const dz = cover.center(j) - cz;
        for (let i = i0; i <= i1; i++) {
            const dx = cover.center(i) - cx;
            if (Math.abs(dx * hx + dz * hz) > halfLength || Math.abs(dx * hz - dz * hx) > halfWidth) continue;
            const page = cover.pageAt(i >> 6, j >> 6);
            if (!page) continue;
            const x = i & (PAGE - 1);
            const z = j & (PAGE - 1);
            const value = page.data[z * PAGE + x]!;
            if ((value & FIELD_ID) !== id || (value & (CROP | CUT)) !== CROP) continue;
            page.data[z * PAGE + x] = value | CUT;
            cover.touch(page, x, z, x, z);
            cut++;
        }
    }
    return cut;
}

/** Whether a crop stands uncut at a ground point. */
export function cropStands(world: World, x: number, z: number): boolean {
    const cover = world.resource(Ground).cover;
    const i = cover.cell(x);
    const j = cover.cell(z);
    if (i < 0 || j < 0 || i >= cover.size || j >= cover.size) return false;
    const value = cover.pageAt(i >> 6, j >> 6)?.data[(j & (PAGE - 1)) * PAGE + (i & (PAGE - 1))] ?? 0;
    return (value & (CROP | CUT)) === CROP;
}

/** Mark harvests whose combine is back in its bay as done, and park it. */
function finish(world: World): void {
    for (const job of world.resource(Harvest).harvesters.values()) {
        if (job.done || job.vehicle.moving) continue;
        job.done = true;
        job.worked = job.total;
        parkVehicle(world, job.vehicle);
        world.resource(Fields).version++;
    }
}

/** Run every vehicle forward by `seconds` without rendering, in short steps (tests, fast-forward). */
export function advanceHarvest(world: World, seconds: number, step = 0.05): void {
    for (let t = 0; t < seconds; t += step) advanceVehicles(world, Math.min(step, seconds - t));
    finish(world);
}

/**
 * Forget a harvest. A combine still out drives back to its barn (or, with `home`, is put straight back in its
 * bay). Sowing the field again, or deleting it, clears its cut cells.
 */
function remove(world: World, id: number, home = false): void {
    const harvest = world.resource(Harvest);
    const job = harvest.harvesters.get(id);
    if (!job) return;
    harvest.harvesters.delete(id);
    const vehicle = job.vehicle;
    vehicle.onMove = null;
    if (job.done) return;
    const barn = homeBarn(world, vehicle);
    if (home || !barn || !vehicle.home) {
        parkVehicle(world, vehicle);
        return;
    }
    const apron = barn.apron(vehicle.home.bay, vehicle.length);
    const graph = world.resource(Roads).graph;
    const back = [
        ...route(graph, vehicle.position, apron, vehicle.topSpeed, { preferRoads: true, arrive: "Reach the front of the barn" }),
        ...barn.enterBay(vehicle.home.bay, vehicle.length),
    ];
    vehicle.drive(avoidBuildings(world.resource(Structures).list, vehicle.position, back));
    vehicle.task = "Returning to barn";
}

/** Drop harvests whose field was deleted or sown again. */
function validate(world: World): void {
    const fields = world.resource(Fields);
    for (const [id, job] of world.resource(Harvest).harvesters) {
        const field = fields.list.find((f) => f.id === id);
        if (!field?.crop || field.sown !== job.sown) remove(world, id);
    }
}

export const HarvestPlugin: Plugin = {
    name: "Harvest",
    dependencies: [FieldsPlugin, VehiclesPlugin, StructuresPlugin],
    systems: [
        {
            name: "Harvest/Update",
            update(world) {
                const harvest = world.resource(Harvest);
                const fields = world.resource(Fields);
                const terrain = world.resource(Terrain);
                if (harvest.terrainVersion !== terrain.version) {
                    // A new heightmap is a new farm: every field stands again.
                    harvest.terrainVersion = terrain.version;
                    for (const id of [...harvest.harvesters.keys()]) remove(world, id, true);
                }
                if (harvest.fieldsVersion !== fields.version) {
                    harvest.fieldsVersion = fields.version;
                    validate(world);
                }
                // VehiclesPlugin drives the harvesters; their onMove cuts the crop.
                finish(world);
            },
        },
    ],
};
