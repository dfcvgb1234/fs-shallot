import { MeshInstance, MeshMaterial, type Plugin, Transform, type World } from "@dylanebert/shallot";
import { boxMaterial } from "../boxes";
import { GRAINS } from "../fields/crop-types";
import { type Good, GOODS } from "../goods";
import { type Compartment, FlatStorage, GrainDock, type PartShape, Silo, Structures } from "../structures";
import { BaleTrailer, Harvester, isLoader, PALLET, TippingBed, Trailer, Truck, standingHeight, Vehicles } from "../vehicles";
import { partMesh } from "../view/shapes";
import { shownVehicle } from "../view/between";
import { vehicleNode, VehicleViewPlugin } from "../view/vehicles";
import { StructureViewPlugin } from "../view/structures";
import { Haul } from ".";
import { GoodsHaul } from "./goods-jobs";
import { axisAngle, compose, IDENTITY, multiply, type Pose, type Quat, rotate, type Vec3 } from "../vehicles/rig";
import { ConnectPlugin } from "../protocol/local";

/** One piece of grain, or of another loose good, to draw this frame, in world space. */
interface Piece {
    good: Good;
    shape: PartShape;
    at: Vec3;
    size: Vec3;
    rotation: Quat;
}

/** Entities that draw the grain in beds, on grates and falling between them, reused from frame to frame. */
export const GrainView = {
    create: () => ({
        pools: new Map<string, { good: Good; shape: PartShape; pool: number[] }>(),
        /** Make one of each shape and color now, so its pipeline compiles at start rather than at the first harvest. */
        warm(world: World) {
            draw(world, []);
        },
    }),
};

const HIDDEN: Piece = { good: "wheat", shape: "box", at: [0, -1000, 0], size: [0.01, 0.01, 0.01], rotation: IDENTITY };

function draw(world: World, pieces: readonly Piece[]): void {
    const { pools } = world.resource(GrainView);
    const transform = world.storage(Transform);
    // One of each for the grains to begin with, and for other goods once there are any to draw.
    const kinds = pools.size ? pieces : GRAINS.flatMap((good) => (["box", "dome", "cylinder"] as const).map((shape) => ({ good, shape })));
    for (const { good, shape } of kinds) if (!pools.has(`${good} ${shape}`)) pools.set(`${good} ${shape}`, { good, shape, pool: [] });
    for (const { good, shape, pool } of pools.values()) {
        const wanted = pieces.filter((piece) => piece.shape === shape && piece.good === good);
        while (pool.length < Math.max(1, wanted.length)) {
            const entity = world.create();
            world.add(entity, Transform);
            world.add(entity, MeshInstance, partMesh(world, shape));
            world.add(entity, MeshMaterial, boxMaterial(world, GOODS[good].color, 1, 0.95));
            pool.push(entity);
        }
        pool.forEach((entity, i) => {
            const { at, size, rotation } = wanted[i] ?? HIDDEN;
            transform.translation.set(entity, ...at);
            transform.rotation.set(entity, ...rotation);
            transform.scale.set(entity, ...size);
        });
    }
}

/** A stream of grain from one point down to another, `across` × `thick` meters. */
function stream(good: Good, from: Vec3, to: Vec3, across: number, thick: number, heading: number): Piece {
    const d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    const height = Math.max(0.05, Math.hypot(...d));
    // Lean the upright cylinder along the fall.
    const lean = Math.acos(Math.max(-1, Math.min(1, -d[1] / height)));
    const flat = Math.hypot(d[0], d[2]);
    const tilt: Quat = flat < 1e-6 ? IDENTITY : axisAngle([-d[2] / flat, 0, d[0] / flat], lean);
    return {
        good,
        shape: "cylinder",
        at: [from[0] + d[0] / 2, from[1] + d[1] / 2, from[2] + d[2] / 2],
        size: [across, height, thick],
        rotation: multiply(tilt, axisAngle([0, 1, 0], heading)),
    };
}

/** How steep loose grain lies, and the highest it lies against a wall. */
const REPOSE = Math.tan(0.47);
const HIGHEST = 2.8;
/** Meters thick that its surface is drawn. */
const SKIN = 0.3;

/** The heap in a compartment: down from the back wall to its foot, and flat on top once it reaches the top of the wall. */
function heap(compartment: Compartment): Piece[] {
    const { grain, crop: good, depth, width, face, floor, heading } = compartment;
    if (grain < 1) return [];
    const back = -depth / 2 + 0.3;
    const tall = Math.min(HIGHEST, (face - back) * REPOSE);
    const slope = Math.atan(REPOSE);
    const run = tall / REPOSE;
    const across = width - 0.3;
    const turn = axisAngle([0, 1, 0], heading);
    const piece = (y: number, z: number, long: number, pitch: number): Piece => {
        const [x, wz] = compartment.toWorld(0, z);
        return { good, shape: "box", at: [x, floor + y, wz], size: [across, SKIN, long], rotation: multiply(turn, axisAngle([1, 0, 0], pitch)) };
    };
    // Its upper side goes from the foot of the heap to the top.
    const under = SKIN / 2 / Math.cos(slope);
    const pieces = [piece(tall / 2 - under, face - run / 2, Math.hypot(run, tall), slope)];
    if (face - run > back + 0.05) pieces.push(piece(tall - SKIN / 2, (back + face - run) / 2, face - run - back, 0));
    return pieces;
}

/** Draw all the grain there is to see. */
export function syncGrain(world: World): void {
    const pieces: Piece[] = [];
    const vehicles = world.resource(Vehicles).list;
    const beds = vehicles.filter((v): v is Truck | Trailer => v instanceof Truck || v instanceof Trailer);
    const docks = world.resource(Structures).list.filter((s) => s instanceof GrainDock);
    const { jobs } = world.resource(Haul);
    /** the top of the grain in the middle of each bed */
    const tops: Vec3[] = [];
    /** the top of the grain in a bed under a point, or null */
    const topUnder = (x: number, z: number): number | null => {
        for (const { from, to } of surfaces) {
            const [dx, dz] = [to[0] - from[0], to[2] - from[2]];
            const t = Math.max(0, Math.min(1, ((x - from[0]) * dx + (z - from[2]) * dz) / (dx * dx + dz * dz || 1)));
            if (Math.hypot(from[0] + dx * t - x, from[2] + dz * t - z) < 1.5) return from[1] + (to[1] - from[1]) * t;
        }
        return null;
    };
    /** the top of the grain along the middle of each bed, from its back to its front */
    const surfaces: { from: Vec3; to: Vec3 }[] = [];
    for (const vehicle of beds) {
        const { bed } = vehicle;
        const { bottom, top, height, from, to, floor } = bed.space;
        const pose = vehicleNode(world, vehicle, "Bed");
        if (!pose) continue;
        const length = (to - from) * bed.spread;
        const level = Math.min(1, bed.load / bed.capacity / bed.spread);
        const width = bottom + (top - bottom) * level;
        const middle = from + length / 2;
        // Its share of the fill heaped up in the middle.
        const crown = Math.min(0.35, level * 0.8);
        const surface = floor + Math.max(0.03, level * height - crown * 0.3);
        const place = (y: number, z = middle): Pose => compose(pose, { translation: [0, y, z], rotation: IDENTITY, scale: 1 });
        surfaces.push({ from: place(surface + crown, from).translation, to: place(surface + crown, to).translation });
        tops.push(place(surface + crown).translation);
        if (bed.load <= 1) continue;
        pieces.push({ good: bed.good, shape: "box", at: place(surface - 0.02).translation, size: [width, 0.04, length], rotation: pose.rotation });
        pieces.push({ good: bed.good, shape: "dome", at: place(surface).translation, size: [width * 0.98, crown, length * 0.98], rotation: pose.rotation });
        if (bed.flow <= 0) continue;
        // Over the tail of the bed, down to the ground behind it.
        const lip = compose(pose, { translation: [0, floor + 0.08, -0.15], rotation: IDENTITY, scale: 1 }).translation;
        const [bx, , bz] = rotate(shownVehicle(world, vehicle).groundPose(world).rotation, [0, 0, -0.35]);
        const foot: Vec3 = [lip[0] + bx, shownVehicle(world, vehicle).groundPose(world).translation[1], lip[2] + bz];
        pieces.push(stream(bed.good, lip, foot, bottom * 0.8, 0.22, shownVehicle(world, vehicle).shownHeading));
    }
    for (const vehicle of vehicles) {
        if (!(vehicle instanceof Harvester) || !vehicle.unloading || vehicle.augerOut < 1 || vehicle.grain <= 0) continue;
        const root = shownVehicle(world, vehicle).groundPose(world);
        const from = compose(root, { translation: vehicle.spout, rotation: IDENTITY, scale: 1 }).translation;
        const under = tops.find((t) => Math.hypot(t[0] - from[0], t[2] - from[2]) < 2.5);
        pieces.push(stream(vehicle.crop, from, [from[0], under ? under[1] : root.translation[1], from[2]], 0.3, 0.3, 0));
    }
    const filling = [
        ...jobs.filter((job) => job.stage === "filling"),
        ...world.resource(GoodsHaul).jobs.flatMap(({ stage, dock, cargo, amount }) => (stage === "loading" && cargo instanceof TippingBed ? [{ dock, bed: cargo, amount }] : [])),
    ];
    for (const { dock, bed, amount } of filling) {
        if (!(dock instanceof Silo) || bed.load >= amount) continue;
        const [x, z] = dock.toWorld(dock.spout[0], dock.spout[2]);
        const mouth = dock.floor + dock.spout[1] - 0.3;
        pieces.push(stream(bed.good, [x, mouth, z], [x, topUnder(x, z) ?? dock.floor, z], 0.32, 0.32, 0));
    }
    for (const silo of docks) {
        if (silo.heap < 1) continue;
        // A low cone of loose grain: as wide as it takes to hold the heap.
        const tall = Math.min(0.9, Math.cbrt(silo.heap / 1000) * 0.55);
        const [x, z] = silo.toWorld(0, silo.grateZ);
        pieces.push({ good: silo.heapCrop, shape: "dome", at: [x, silo.floor - 0.05, z], size: [tall * 3.6, tall, tall * 2.4], rotation: axisAngle([0, 1, 0], silo.heading) });
    }
    for (const storage of world.resource(Structures).list) if (storage instanceof FlatStorage && storage.construction === null) pieces.push(...storage.compartments.flatMap(heap));
    for (const vehicle of vehicles) {
        if (!isLoader(vehicle) || vehicle.bucket.load < 1) continue;
        const pose = vehicleNode(world, vehicle, "Bucket");
        if (!pose) continue;
        const { load, capacity, crop } = vehicle.bucket;
        const spot = (y: number, z: number): Vec3 => compose(pose, { translation: [0, y, z], rotation: IDENTITY, scale: 1 }).translation;
        const wide = vehicle.width * 0.86;
        pieces.push({ good: crop, shape: "dome", at: spot(-0.28, 0.48), size: [wide, 0.3 + 0.55 * Math.min(1, load / capacity), 0.95], rotation: pose.rotation });
        if (shownVehicle(world, vehicle).tipped < 0.2) continue;
        const lip = spot(-0.3, 1);
        pieces.push(stream(crop, lip, [lip[0], topUnder(lip[0], lip[2]) ?? standingHeight(world, lip[0], lip[2]), lip[2]], wide * 0.8, 0.25, vehicle.shownHeading));
    }
    // Goods on pallets.
    for (const vehicle of vehicles) {
        if (!(vehicle instanceof BaleTrailer)) continue;
        const poses = vehicle.palletPoses();
        const root = poses.length ? shownVehicle(world, vehicle).groundPose(world) : null;
        for (const pose of poses) {
            const { translation, rotation } = compose(root!, pose);
            pieces.push({ good: vehicle.freight.good, shape: "box", at: translation, size: PALLET, rotation });
        }
    }
    draw(world, pieces);
}

export const GrainViewPlugin: Plugin = {
    name: "GrainView",
    dependencies: [ConnectPlugin, VehicleViewPlugin, StructureViewPlugin],
    initialize(world) {
        world.resource(GrainView).warm(world);
    },
    systems: [{ name: "Haul/Grain", update: syncGrain }],
};
