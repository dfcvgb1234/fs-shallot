import {
    Materials,
    MeshInstance,
    MeshMaterial,
    StandardMaterial,
    Transform,
    type World,
} from "@dylanebert/shallot";
import type { MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import type { Point2 } from "../fields/geometry";
import { heightAt, Terrain } from "../terrain";

/** The kinds of vehicle; each has a category base class in `./categories`. */
export type VehicleCategory = "harvester" | "tractor" | "truck" | "support";

/** A point to drive to. `working` segments (the one ending here) are driven at the vehicle's working speed. */
export interface Waypoint {
    x: number;
    z: number;
    working?: boolean;
}

/**
 * One box of a vehicle's look, in the vehicle's frame: x to its right, y up from the ground, z forward.
 * `offset` is the box's center; `size` its full width, height and length.
 */
export interface VehiclePart {
    offset: [number, number, number];
    size: [number, number, number];
    /** sRGB 0–1 */
    color: [number, number, number];
}

/** Creeping speed near a stop, so a vehicle always reaches the end of its path. */
const CREEP = 0.4;
/** Seconds per movement sub-step, so braking and corners stay smooth at low frame rates. */
const SUB_STEP = 1 / 60;

/**
 * Base class for every vehicle. Subclasses set the standard values below as class fields (category base
 * classes in `./categories` set the defaults for their kind; concrete models in `./models` override what
 * differs). The base class drives along a path of waypoints: it accelerates up to its top speed (or its
 * working speed on working segments), brakes ahead of corners and the end of the path, and reports each
 * stretch it moves over to `onMove`, which jobs such as harvesting use to act on the ground.
 *
 * Movement (`advance`) is plain state, so it can run and be tested without a world; `spawn`, `sync` and
 * `despawn` connect it to entities.
 */
export abstract class Vehicle {
    abstract readonly category: VehicleCategory;
    /** display name of the model */
    abstract readonly model: string;

    // Driving.
    /** m/s on the road */
    readonly topSpeed: number = 8;
    /** m/s while doing field work */
    readonly workingSpeed: number = 3;
    /** m/s² speeding up */
    readonly acceleration: number = 1.5;
    /** m/s² slowing down */
    readonly braking: number = 3;
    /** m/s through a sharp corner */
    readonly turnSpeed: number = 2;

    // Body, in meters.
    readonly width: number = 2.5;
    readonly length: number = 5;
    readonly height: number = 2.5;
    /** sRGB 0–1 body color */
    readonly color: [number, number, number] = [0.5, 0.5, 0.5];

    // Running costs.
    /** liters */
    readonly fuelCapacity: number = 300;
    /** liters per km */
    readonly fuelPerKm: number = 1;

    // State.
    entities: number[] = [];
    position: Point2 = [0, 0];
    /** radians around the vertical; 0 faces +z */
    heading = 0;
    /** m/s */
    speed = 0;
    /** liters left */
    fuel = 0;
    path: Waypoint[] = [];
    /** index of the waypoint being driven to */
    target = 0;
    /** meters driven along the current path */
    travelled = 0;
    /** called for each stretch the vehicle moves over */
    onMove: ((from: Point2, to: Point2, heading: number) => void) | null = null;

    /** Whether the vehicle has a path and has not reached its end. */
    get moving(): boolean {
        return this.target < this.path.length;
    }

    /** Length of the remaining path plus what has been driven: the whole job, in meters. */
    get pathLength(): number {
        let total = 0;
        let [x, z] = this.pathStart;
        for (const point of this.path) {
            total += Math.hypot(point.x - x, point.z - z);
            x = point.x;
            z = point.z;
        }
        return total;
    }

    private pathStart: Point2 = [0, 0];

    /** The boxes the vehicle is drawn with. Default: one body box; subclasses add attachments. */
    parts(): VehiclePart[] {
        return [{ offset: [0, this.height / 2, 0], size: [this.width, this.height, this.length], color: this.color }];
    }

    /** Put the vehicle at a point, facing `heading`, stopped and with a full tank. */
    place(at: Point2, heading = 0): this {
        this.position = [at[0], at[1]];
        this.heading = heading;
        this.speed = 0;
        this.fuel = this.fuelCapacity;
        return this;
    }

    /** Start driving along waypoints from the current position. */
    drive(path: readonly Waypoint[]): void {
        this.path = path.map((p) => ({ ...p }));
        this.pathStart = [this.position[0], this.position[1]];
        this.target = 0;
        this.travelled = 0;
        const first = this.path[0];
        if (first && this.speed === 0) this.heading = Math.atan2(first.x - this.position[0], first.z - this.position[1]);
    }

    /** Cruise speed on the segment ending at waypoint i. */
    private cruise(i: number): number {
        return this.path[i]?.working ? this.workingSpeed : this.topSpeed;
    }

    /**
     * Speed allowed now: the segment's cruise speed, and no faster than lets the vehicle brake in time for
     * each corner ahead (sharp corners to turn speed, a slower segment to its speed) and to stop at the end.
     */
    private speedLimit(): number {
        const horizon = (this.topSpeed * this.topSpeed) / (2 * this.braking);
        let limit = this.cruise(this.target);
        let [px, pz] = this.position;
        let distance = 0;
        for (let j = this.target; j < this.path.length; j++) {
            const point = this.path[j]!;
            distance += Math.hypot(point.x - px, point.z - pz);
            if (distance > horizon) break;
            const next = this.path[j + 1];
            let cornerSpeed = 0;
            if (next) {
                const inX = point.x - px;
                const inZ = point.z - pz;
                const outX = next.x - point.x;
                const outZ = next.z - point.z;
                const turn = Math.abs(Math.atan2(inX * outZ - inZ * outX, inX * outX + inZ * outZ));
                const through = Math.min(this.cruise(j), this.cruise(j + 1));
                // Gentle bends keep speed; from about 70° on, the vehicle slows to its turn speed.
                const sharp = Math.min(1, Math.max(0, (turn - 0.2) / 1));
                cornerSpeed = Math.min(through, through + (this.turnSpeed - through) * sharp);
            }
            // Measured from where this step will end, so braking starts in time.
            const room = Math.max(0, distance - this.speed * SUB_STEP);
            limit = Math.min(limit, Math.sqrt(cornerSpeed * cornerSpeed + 2 * this.braking * room));
            px = point.x;
            pz = point.z;
        }
        return limit;
    }

    /**
     * Move along the path for `dt` seconds. Returns the meters moved. Calls `onMove` for each stretch, and
     * uses fuel by distance; an empty tank stops the vehicle.
     */
    advance(dt: number): number {
        let moved = 0;
        for (let left = dt; left > 1e-9 && this.moving && this.fuel > 0; left -= SUB_STEP) {
            const step = Math.min(SUB_STEP, left);
            const desired = Math.max(this.speedLimit(), CREEP);
            this.speed =
                this.speed < desired
                    ? Math.min(desired, this.speed + this.acceleration * step)
                    : Math.max(desired, this.speed - this.braking * step);
            let budget = Math.max(this.speed, CREEP) * step;
            while (budget > 1e-9 && this.moving) {
                const point = this.path[this.target]!;
                const dx = point.x - this.position[0];
                const dz = point.z - this.position[1];
                const distance = Math.hypot(dx, dz);
                if (distance > 1e-6) this.heading = Math.atan2(dx, dz);
                const move = Math.min(budget, distance);
                const to: Point2 =
                    move < distance
                        ? [this.position[0] + (dx / distance) * move, this.position[1] + (dz / distance) * move]
                        : [point.x, point.z];
                this.onMove?.(this.position, to, this.heading);
                this.position = to;
                budget -= move;
                moved += move;
                if (move >= distance) this.target++;
            }
        }
        if (!this.moving) this.speed = 0;
        this.travelled += moved;
        this.fuel = Math.max(0, this.fuel - (moved / 1000) * this.fuelPerKm);
        return moved;
    }

    /** Create the vehicle's entities, one per part. */
    spawn(world: World): this {
        const cache = world.resource(VehicleMaterials);
        for (const part of this.parts()) {
            const key = part.color.join(",");
            let material = cache.get(key);
            if (!material) {
                material = world.resource(Materials).add(
                    StandardMaterial({ baseColor: [...part.color, 1], perceptualRoughness: 0.55 }),
                );
                cache.set(key, material);
            }
            const entity = world.create();
            world.add(entity, Transform, { scale: part.size });
            world.add(entity, MeshInstance);
            world.add(entity, MeshMaterial, material);
            this.entities.push(entity);
        }
        this.sync(world);
        return this;
    }

    /** Write the vehicle's pose to its entities, standing on the terrain (or the water surface). */
    sync(world: World): void {
        const map = world.resource(Terrain).map;
        const [x, z] = this.position;
        const ground = map ? Math.max(heightAt(map, x, z), 0) : 0;
        const sin = Math.sin(this.heading);
        const cos = Math.cos(this.heading);
        const half = this.heading / 2;
        const transform = world.storage(Transform);
        const parts = this.parts();
        for (let i = 0; i < this.entities.length; i++) {
            const [ox, oy, oz] = parts[i]!.offset;
            const entity = this.entities[i]!;
            transform.translation.set(entity, x + ox * cos + oz * sin, ground + oy, z - ox * sin + oz * cos);
            transform.rotation.set(entity, 0, Math.sin(half), 0, Math.cos(half));
        }
    }

    /** Remove the vehicle's entities. */
    despawn(world: World): void {
        for (const entity of this.entities) world.destroy(entity);
        this.entities = [];
    }
}

/** One material per vehicle color, shared by every vehicle. */
export const VehicleMaterials = {
    create: () => new Map<string, MaterialHandle>(),
};
