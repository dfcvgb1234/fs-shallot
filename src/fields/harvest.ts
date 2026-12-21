import type { Plugin, World } from "@dylanebert/shallot";
import { type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { TerrainTexture } from "../terrain/material";
import { type Field, Fields, FieldsPlugin } from ".";
import { cropReach } from "./crops";
import { bounds, center, type Point2, pointInPolygon, polygonArea } from "./geometry";
import { closestOnSegment, Roads, route } from "../roads";
import { homeBarn, idleVehicle, parkVehicle, StructuresPlugin } from "../structures";
import { advanceVehicles, type Harvester, VehiclesPlugin, type Waypoint } from "../vehicles";

/** Lanes overlap a little so no strip of wheat is left between passes. */
const LANE_OVERLAP = 0.9;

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
 * `margin` grows the covered area past the outline on every side, for crops that lean over the edge.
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

/** Distance from (x, z) to the segment a–b. */
function segmentDistance(x: number, z: number, a: Point2, b: Point2): number {
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length2 = dx * dx + dz * dz;
    const t = length2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / length2)) : 0;
    return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
}

/** How far past its outline a field's harvest reaches: its crop's lean plus a cell of the cut mask. */
export function harvestMargin(field: Pick<Field, "points">, cellSize: number): number {
    return cropReach(polygonArea(field.points)) + cellSize * 0.75;
}

/**
 * Which planted field each cut-mask cell belongs to (0 for none): the cells inside a field's outline and
 * within its harvest margin outside it, so stalks leaning over the edge are cut too. Where two fields'
 * margins overlap, the earlier field keeps the cell.
 */
export function harvestOwners(list: readonly Field[], map: Pick<Heightmap, "settings">): Int32Array<ArrayBuffer> {
    const owners = new Int32Array(RESOLUTION * RESOLUTION);
    const size = map.settings.size;
    const cells = RESOLUTION - 1;
    const cell = size / cells;
    const toIndex = (v: number) => (v / size + 0.5) * cells;
    for (const field of list) {
        if (!field.crop) continue;
        const margin = harvestMargin(field, cell);
        const [minX, minZ, maxX, maxZ] = bounds(field.points);
        const i0 = Math.max(0, Math.floor(toIndex(minX - margin)));
        const i1 = Math.min(cells, Math.ceil(toIndex(maxX + margin)));
        const j0 = Math.max(0, Math.floor(toIndex(minZ - margin)));
        const j1 = Math.min(cells, Math.ceil(toIndex(maxZ + margin)));
        for (let j = j0; j <= j1; j++) {
            const z = j * cell - size / 2;
            for (let i = i0; i <= i1; i++) {
                const k = j * RESOLUTION + i;
                if (owners[k] !== 0) continue;
                const x = i * cell - size / 2;
                let inside = pointInPolygon(x, z, field.points);
                for (let e = 0; !inside && e < field.points.length; e++)
                    inside =
                        segmentDistance(x, z, field.points[e]!, field.points[(e + 1) % field.points.length]!) <=
                        margin;
                if (inside) owners[k] = field.id;
            }
        }
    }
    return owners;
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

/** Harvest state: the cut mask over the heightmap grid and one harvester per field being harvested. */
export const Harvest = {
    create: () => ({
        /** 1 where the crop is cut, per heightmap sample */
        cut: new Float32Array(RESOLUTION * RESOLUTION),
        /** texel rectangle changed since the last upload: x0, y0, x1, y1 (inclusive) */
        dirty: null as [number, number, number, number] | null,
        harvesters: new Map<number, HarvestJob>(),
        /** planted field id per cell, including the margin past each outline; see harvestOwners */
        owners: new Int32Array(RESOLUTION * RESOLUTION),
        idsVersion: -1,
        terrainVersion: -1,
    }),
};

export type HarvestStatus =
    | { state: "none" }
    | { state: "travelling" | "harvesting" | "returning" | "done"; progress: number };

/** Whether a field is being or has been harvested, what its combine is doing, and how far along the work is. */
export function harvestStatus(world: World, id: number): HarvestStatus {
    const job = world.resource(Harvest).harvesters.get(id);
    if (!job) return { state: "none" };
    const progress = job.total > 0 ? Math.min(1, job.worked / job.total) : 1;
    const target = job.vehicle.target;
    const state = job.done
        ? "done"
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
    const map = world.resource(Terrain).map;
    if (!field || !map || harvestProblem(world, id)) return false;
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
    });
    const last = approach[approach.length - 1];
    const entry: Point2 = last ? [last.x, last.z] : nearestEdgePoint(field.points, apron);
    const margin = harvestMargin(field, map.settings.size / (RESOLUTION - 1));
    const lanes: Waypoint[] = harvestPath(field.points, entry, vehicle, margin).map(([x, z], i) => ({
        x,
        z,
        working: i % 2 === 1,
    }));
    const out = [...barn.leaveBay(bay, length), ...approach];
    const end = lanes[lanes.length - 1] ?? { x: entry[0], z: entry[1] };
    const back = [
        ...route(graph, [end.x, end.z], apron, vehicle.topSpeed, { preferRoads: true }),
        ...barn.enterBay(bay, length)];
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
        cutSwath(world, id, from, to, heading, vehicle);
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

/** Mark the cells of field `id` under a harvester's footprint, moving from a to b, as cut. */
export function cutSwath(world: World, id: number, a: Point2, b: Point2, heading: number, cutter: Cutter): void {
    const harvest = world.resource(Harvest);
    const owners = harvest.owners;
    const map = world.resource(Terrain).map;
    if (!map) return;
    const size = map.settings.size;
    const cells = RESOLUTION - 1;
    const cell = size / cells;
    const hx = Math.sin(heading);
    const hz = Math.cos(heading);
    const cx = (a[0] + b[0]) / 2;
    const cz = (a[1] + b[1]) / 2;
    const halfLength = cutter.reach / 2 + Math.hypot(b[0] - a[0], b[1] - a[1]) / 2;
    const halfWidth = cutter.harvestWidth / 2;
    const reach = Math.hypot(halfLength, halfWidth);
    const toIndex = (v: number) => (v / size + 0.5) * cells;
    const i0 = Math.max(0, Math.floor(toIndex(cx - reach)));
    const i1 = Math.min(cells, Math.ceil(toIndex(cx + reach)));
    const j0 = Math.max(0, Math.floor(toIndex(cz - reach)));
    const j1 = Math.min(cells, Math.ceil(toIndex(cz + reach)));
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -1;
    let y1 = -1;
    for (let j = j0; j <= j1; j++) {
        const dz = j * cell - size / 2 - cz;
        for (let i = i0; i <= i1; i++) {
            const k = j * RESOLUTION + i;
            if (owners[k] !== id || harvest.cut[k] === 1) continue;
            const dx = i * cell - size / 2 - cx;
            if (Math.abs(dx * hx + dz * hz) > halfLength || Math.abs(dx * hz - dz * hx) > halfWidth) continue;
            harvest.cut[k] = 1;
            x0 = Math.min(x0, i);
            x1 = Math.max(x1, i);
            y0 = Math.min(y0, j);
            y1 = Math.max(y1, j);
        }
    }
    if (x1 < 0) return;
    const d = harvest.dirty;
    harvest.dirty = d
        ? [Math.min(d[0], x0), Math.min(d[1], y0), Math.max(d[2], x1), Math.max(d[3], y1)]
        : [x0, y0, x1, y1];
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
 * bay). Its cut cells are cleared by `validate`.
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
    vehicle.drive([
        ...route(graph, vehicle.position, apron, vehicle.topSpeed, { preferRoads: true }),
        ...barn.enterBay(vehicle.home.bay, vehicle.length),
    ]);
    vehicle.task = "Returning to barn";
}

/** Recompute cell ownership; drop harvests whose field was deleted or replanted, and clear their cut cells. */
function validate(world: World): void {
    const harvest = world.resource(Harvest);
    const fields = world.resource(Fields);
    const map = world.resource(Terrain).map;
    if (map) harvest.owners = harvestOwners(fields.list, map);
    for (const [id, job] of harvest.harvesters) {
        const field = fields.list.find((f) => f.id === id);
        if (!field?.crop || field.sown !== job.sown) remove(world, id);
    }
    let changed = false;
    for (let k = 0; k < harvest.cut.length; k++) {
        if (harvest.cut[k] === 0) continue;
        const id = harvest.owners[k]!;
        if (id > 0 && harvest.harvesters.has(id)) continue;
        harvest.cut[k] = 0;
        changed = true;
    }
    if (changed) harvest.dirty = [0, 0, RESOLUTION - 1, RESOLUTION - 1];
}

function upload(world: World): void {
    const harvest = world.resource(Harvest);
    const texture = world.resource(TerrainTexture).harvest;
    const d = harvest.dirty;
    if (!d || !texture) return;
    const [x0, y0, x1, y1] = d;
    world.gpu.device.queue.writeTexture(
        { texture, origin: [x0, y0] },
        harvest.cut,
        { offset: (y0 * RESOLUTION + x0) * 4, bytesPerRow: RESOLUTION * 4 },
        [x1 - x0 + 1, y1 - y0 + 1],
    );
    harvest.dirty = null;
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
                    // A new heightmap moves every cell: start over.
                    harvest.terrainVersion = terrain.version;
                    for (const id of [...harvest.harvesters.keys()]) remove(world, id, true);
                    harvest.cut.fill(0);
                    harvest.dirty = [0, 0, RESOLUTION - 1, RESOLUTION - 1];
                }
                if (harvest.idsVersion !== fields.idsVersion) {
                    harvest.idsVersion = fields.idsVersion;
                    validate(world);
                }
                // VehiclesPlugin drives the harvesters; their onMove cuts the mask.
                finish(world);
                upload(world);
            },
        },
    ],
};
