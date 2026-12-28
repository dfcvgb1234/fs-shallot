import { MeshInstance, MeshMaterial, Transform, type World } from "@dylanebert/shallot";
import type { Gltf } from "@dylanebert/shallot/gltf";
import { ModelAssets } from "../assets";
import { boxMaterial } from "../boxes";
import type { Point2 } from "../fields/geometry";
import { heightAt, shownMap } from "../terrain";
import { Floors } from "./floors";
import { angleDelta, axisAngle, compose, IDENTITY, multiply, type Pose, type Quat, type Vec3 } from "./rig";

/** The kinds of vehicle; each has a category base class in `./categories`. */
export type VehicleCategory = "harvester" | "tractor" | "truck" | "trailer" | "drill" | "header" | "plough" | "cultivator" | "disc-harrow" | "seedbed" | "spreader" | "sprayer" | "self-propelled" | "mower" | "baler" | "bale-trailer" | "tanker" | "livestock-trailer" | "water-tanker" | "feed-mixer" | "straw-blower" | "manure-spreader";

/** A point to drive to. `working` segments (the one ending here) are driven at the vehicle's working speed. */
export interface Waypoint {
    x: number;
    z: number;
    working?: boolean;
    /** m/s cap on the segment ending here, e.g. the road surface's */
    maxSpeed?: number;
    /** drive the segment ending here backwards (into a parking bay) */
    reverse?: boolean;
    /** what it is for, in a few words, for debugging (see `src/path-debug`) */
    why?: string;
}

/** m/s cap while reversing. */
export const REVERSE_SPEED = 2;

/**
 * One box of a vehicle's look, in the vehicle's frame: x to its left, y up from the ground, z forward
 * (the frame glTF models use too).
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
/** m/s² sideways that vehicles take a curve with; tighter curves are driven slower. */
const CORNERING = 3;
/** Seconds per movement sub-step, so braking and corners stay smooth at low frame rates. */
const SUB_STEP = 1 / 60;
/** Steered wheels' largest angle, radians. */
const MAX_STEER = 0.6;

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

    /** which axle steers */
    readonly steering: "front" | "rear" = "front";

    // Look.
    /**
     * glTF/GLB model, as a path under `public/` (e.g. "models/combine.glb"), or null to draw `parts()` as
     * boxes. The model's frame is the vehicle's: x left, y up from the ground, z forward. Nodes named
     * `Wheel…` roll and steer (see `nodeMotion`); categories animate their own parts.
     */
    readonly asset: string | null = null;
    /** meters per model unit */
    readonly modelScale: number = 1;
    /** meters from the axle of a track's drive wheel (a node named `Wheel…_Drive`) to the outside of the belt on it */
    readonly sprocketRadius: number = 0.5;

    /** what it sounds like while it drives: a recording that loops, as a path under `public/`, or null for silence */
    readonly engineSound: string | null = null;

    // Running costs.
    /** liters */
    readonly fuelCapacity: number = 300;
    /** liters per km */
    readonly fuelPerKm: number = 1;

    // State.
    /** set when the vehicle joins the world; 0 before */
    id = 0;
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
    /** the parking and bay the vehicle is kept in */
    home: { parking: number; bay: number } | null = null;
    /** the date it was delivered, for what it is still worth */
    boughtAt = 0;
    /** the loan it was bought on, if any */
    loan?: number;
    /** what it is doing, for display; null when parked */
    task: string | null = null;
    /** a job is running the vehicle, so it is not parked when it stops at the end of a path */
    engaged = false;
    /** brakes to a stop where it is and stays there, keeping its path, until this is cleared */
    holding = false;
    /** the same, for the weather: it waits until it is dry, whatever else it is or isn't held up by */
    rainedOff = false;
    /** path index to stop at: on reaching that many waypoints the vehicle starts `holding` */
    stopAt: number | null = null;
    /** meters driven in total (less reversing), which turns the wheels */
    odometer = 0;
    /** heading the body is drawn at, easing toward `heading` through corners */
    shownHeading = 0;
    /** steered wheels' angle, radians; positive turns left */
    steer = 0;
    /** the loaded model's node tree, when the vehicle is drawn from its asset */
    rig: Rig | null = null;
    /** where each rig node was last drawn */
    private nodePoses: Pose[] = [];
    /** seconds it has been parked with nothing to do */
    rested = 0;
    /** where it was when its entities were last posed */
    posed: { x: number; z: number; heading: number } | null = null;
    /** called for each stretch the vehicle moves over */
    onMove: ((from: Point2, to: Point2, heading: number) => void) | null = null;

    /** Whether the vehicle has a path and has not reached its end. */
    get moving(): boolean {
        return this.target < this.path.length;
    }

    /** Whether something has it stand still where it is. */
    get heldUp(): boolean {
        return this.holding || this.rainedOff;
    }

    /** Whether the vehicle is on the move now: not standing, held up or out of fuel. */
    get driving(): boolean {
        return this.speed > 0 && this.fuel > 0;
    }

    /** Meters of trailer behind the vehicle's own back end. */
    get towed(): number {
        return 0;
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
        this.heading = this.shownHeading = heading;
        this.steer = 0;
        this.speed = 0;
        this.fuel = this.fuelCapacity;
        this.holding = this.rainedOff = false;
        this.stopAt = null;
        return this;
    }

    /** Start driving along waypoints from the current position. Clears any stop or hold of the old path. */
    drive(path: readonly Waypoint[]): void {
        this.path = path.map((p) => ({ ...p }));
        this.pathStart = [this.position[0], this.position[1]];
        this.target = 0;
        this.travelled = 0;
        this.holding = this.rainedOff = false;
        this.stopAt = null;
        const first = this.path[0];
        if (first && this.speed === 0)
            this.heading = this.shownHeading =
                Math.atan2(first.x - this.position[0], first.z - this.position[1]) + (first.reverse ? Math.PI : 0);
    }

    /**
     * Go on along the path as far as waypoint `keep`, and from there along `rest` instead. Unlike `drive` it does so
     * on the move: speed and holding stay as they are. A stop further on than that is forgotten.
     */
    reroute(keep: number, rest: readonly Waypoint[]): void {
        this.path = [...this.path.slice(0, keep + 1), ...rest.map((p) => ({ ...p }))];
        if (this.stopAt !== null && this.stopAt > keep + 1) this.stopAt = null;
    }

    /** Cruise speed on the segment ending at waypoint i. */
    cruise(i: number): number {
        const point = this.path[i];
        let speed = point?.working ? this.workingSpeed : this.topSpeed;
        if (point?.maxSpeed !== undefined) speed = Math.min(speed, point.maxSpeed);
        if (point?.reverse) speed = Math.min(speed, REVERSE_SPEED);
        return speed;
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
                // A curve is a run of small turns: keep to the speed its radius allows.
                const [sx, sz] = j > 0 ? [this.path[j - 1]!.x, this.path[j - 1]!.z] : this.pathStart;
                const stretch = (Math.hypot(point.x - sx, point.z - sz) + Math.hypot(outX, outZ)) / 2;
                const radius = stretch / Math.max(turn, 1e-6);
                cornerSpeed = Math.min(cornerSpeed, Math.max(this.turnSpeed, Math.sqrt(CORNERING * radius)));
                // Changing between forward and reverse needs a stop.
                if (!!next.reverse !== !!point.reverse) cornerSpeed = 0;
            }
            if (this.stopAt === j + 1) cornerSpeed = 0;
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
        let rolled = 0;
        for (let left = dt; left > 1e-9; left -= SUB_STEP) {
            const step = Math.min(SUB_STEP, left);
            this.tick(step);
            if (!this.moving || this.fuel <= 0) continue;
            const creep = this.heldUp ? 0 : CREEP;
            const desired = this.heldUp ? 0 : Math.max(this.speedLimit(), CREEP);
            this.speed =
                this.speed < desired
                    ? Math.min(desired, this.speed + this.acceleration * step)
                    : Math.max(desired, this.speed - this.braking * step);
            let budget = Math.max(this.speed, creep) * step;
            while (budget > 1e-9 && this.moving) {
                const point = this.path[this.target]!;
                const dx = point.x - this.position[0];
                const dz = point.z - this.position[1];
                const distance = Math.hypot(dx, dz);
                if (distance > 1e-6) this.heading = Math.atan2(dx, dz) + (point.reverse ? Math.PI : 0);
                const move = Math.min(budget, distance);
                const to: Point2 =
                    move < distance
                        ? [this.position[0] + (dx / distance) * move, this.position[1] + (dz / distance) * move]
                        : [point.x, point.z];
                this.onMove?.(this.position, to, this.heading);
                this.position = to;
                budget -= move;
                moved += move;
                rolled += point.reverse ? -move : move;
                if (move < distance) continue;
                this.target++;
                if (this.target !== this.stopAt) continue;
                this.stopAt = null;
                this.holding = true;
                this.speed = budget = 0;
            }
        }
        if (!this.moving) this.speed = 0;
        this.travelled += moved;
        this.odometer += rolled;
        this.fuel = Math.max(0, this.fuel - (moved / 1000) * this.fuelPerKm);
        return moved;
    }

    /**
     * Called once per movement sub-step, moving or not, for moving parts and other per-vehicle animation.
     * Subclasses that override it call `super.tick(step)`.
     */
    protected tick(step: number): void {
        const delta = angleDelta(this.shownHeading, this.heading);
        // The drawn body turns smoothly into the path's corners; the steered wheels lead the turn.
        this.shownHeading += delta * (1 - Math.exp(-step * 3));
        const steer = Math.max(-MAX_STEER, Math.min(MAX_STEER, delta * 1.5));
        this.steer += (steer - this.steer) * (1 - Math.exp(-step * 6));
    }

    /** Whether the vehicle is driving a working segment now. */
    get working(): boolean {
        return this.moving && !!this.path[this.target]?.working;
    }

    /**
     * Extra rotation for one node of the glTF model, applied in the node's own frame on top of its rest
     * rotation, or null to leave it at rest. By default, nodes named `Wheel…` roll with the distance driven,
     * and those on the steered axle (`Front` or `Rear` in the name, per `steering`) also steer.
     */
    protected nodeMotion(node: RigNode): Quat | null {
        const wheel = wheelOf(node.name);
        if (!wheel) return null;
        // A track's drive wheel stands clear of the ground: the belt turns it.
        const radius = wheel.drive ? this.sprocketRadius : node.radius;
        const spin = axisAngle([1, 0, 0], this.odometer / Math.max(radius, 0.05));
        if (!wheel[this.steering]) return spin;
        // A rear-steered vehicle turns its rear wheels away from the turn.
        const angle = this.steering === "rear" ? -this.steer : this.steer;
        return multiply(axisAngle([0, 1, 0], angle), spin);
    }

    /** How far one node of the model is moved from its place in its parent's frame, or null to leave it there. */
    protected nodeShift(_node: RigNode): Vec3 | null {
        return null;
    }

    /** Create the vehicle's entities: the glTF model's parts if its asset is loaded, else one box per part. */
    spawn(world: World): this {
        const gltf = this.asset ? world.resource(VehicleAssets).models.get(this.asset) : undefined;
        if (gltf) {
            this.rig = buildRig(gltf);
            for (const primitive of gltf.primitives) {
                const entity = world.create();
                world.add(entity, Transform);
                world.add(entity, MeshInstance, { mesh: primitive.mesh });
                world.add(entity, MeshMaterial, primitive.material);
                this.entities.push(entity);
            }
        } else {
            this.rig = null;
            for (const part of this.parts()) {
                const material = boxMaterial(world, part.color, 1, 0.55);
                const entity = world.create();
                world.add(entity, Transform, { scale: part.size });
                world.add(entity, MeshInstance);
                world.add(entity, MeshMaterial, material);
                this.entities.push(entity);
            }
        }
        this.sync(world);
        return this;
    }

    /**
     * Where the vehicle's frame sits now: on the terrain (or the water surface) under its middle, turned to
     * its drawn heading, and pitched and rolled to the ground under its corners.
     */
    groundPose(world: World): Pose {
        const [x, z] = this.position;
        const sin = Math.sin(this.shownHeading);
        const cos = Math.cos(this.shownHeading);
        const ground = (ox: number, oz: number) => standingHeight(world, x + ox * cos + oz * sin, z - ox * sin + oz * cos);
        const halfLength = this.length * 0.35;
        const halfWidth = this.width * 0.45;
        const front = ground(0, halfLength);
        const rear = ground(0, -halfLength);
        const left = ground(halfWidth, 0);
        const right = ground(-halfWidth, 0);
        const pitch = -Math.atan2(front - rear, 2 * halfLength);
        const roll = Math.atan2(left - right, 2 * halfWidth);
        const rotation = multiply(
            axisAngle([0, 1, 0], this.shownHeading),
            multiply(axisAngle([1, 0, 0], pitch), axisAngle([0, 0, 1], roll)),
        );
        return { translation: [x, (front + rear + left + right) / 4, z], rotation, scale: 1 };
    }

    /** Write the vehicle's pose, and its parts' poses, to its entities: on the ground, or at a given place. */
    sync(world: World, root = this.groundPose(world)): void {
        this.posed = { x: this.position[0], z: this.position[1], heading: this.shownHeading };
        const transform = world.storage(Transform);
        const write = (entity: number, pose: Pose, scale: Vec3) => {
            transform.translation.set(entity, ...pose.translation);
            transform.rotation.set(entity, ...pose.rotation);
            transform.scale.set(entity, ...scale);
        };
        if (this.rig) {
            const model: Pose = { ...root, scale: this.modelScale };
            const globals: Pose[] = [];
            for (const node of this.rig.nodes) {
                const motion = this.nodeMotion(node);
                const shift = this.nodeShift(node);
                const local: Pose = {
                    translation: shift ? [node.translation[0] + shift[0], node.translation[1] + shift[1], node.translation[2] + shift[2]] : node.translation,
                    rotation: motion ? multiply(node.rotation, motion) : node.rotation,
                    scale: node.scale,
                };
                globals.push(compose(node.parent < 0 ? model : globals[node.parent]!, local));
            }
            this.nodePoses = globals;
            for (let i = 0; i < this.entities.length; i++) {
                const pose = globals[this.rig.primitiveNodes[i]!]!;
                write(this.entities[i]!, pose, [pose.scale, pose.scale, pose.scale]);
            }
            return;
        }
        const parts = this.parts();
        for (let i = 0; i < this.entities.length; i++) {
            const part = parts[i]!;
            write(this.entities[i]!, compose(root, { translation: part.offset, rotation: IDENTITY, scale: 1 }), part.size);
        }
    }

    /** Where a node of the model was last drawn, or null (no such node, or drawn as boxes). */
    nodePose(name: string): Pose | null {
        const i = this.rig?.nodes.findIndex((node) => node.name === name) ?? -1;
        return this.nodePoses[i] ?? null;
    }

    /** A point of the vehicle's frame (x left, z forward) on the ground plane, by its drawn heading. */
    toWorld(x: number, z: number): Point2 {
        const sin = Math.sin(this.shownHeading);
        const cos = Math.cos(this.shownHeading);
        return [this.position[0] + x * cos + z * sin, this.position[1] - x * sin + z * cos];
    }

    /** Remove the vehicle's entities. */
    despawn(world: World): void {
        for (const entity of this.entities) world.destroy(entity);
        this.entities = [];
        this.rig = null;
    }
}

/** What the name of a node says about a wheel, or null for anything else. Kept, as every machine asks for every node in every frame. */
const wheelNames = new Map<string, { drive: boolean; front: boolean; rear: boolean } | null>();
function wheelOf(name: string) {
    let wheel = wheelNames.get(name);
    if (wheel === undefined) wheelNames.set(name, (wheel = /^wheel/i.test(name) ? { drive: /_drive$/i.test(name), front: /front/i.test(name), rear: /rear/i.test(name) } : null));
    return wheel;
}

/** Height vehicles stand at: the ground, the water surface or a built floor, whichever is highest. */
export function standingHeight(world: World, x: number, z: number): number {
    const map = shownMap(world);
    let h = map ? Math.max(heightAt(map, x, z), 0) : 0;
    for (const floor of world.resource(Floors)) h = Math.max(h, floor(x, z) ?? -Infinity);
    return h;
}

/** One node of a vehicle's glTF model, at rest, in the model's own units. */
export interface RigNode {
    name: string;
    /** index of the parent in the rig's nodes, or −1 */
    parent: number;
    translation: Vec3;
    rotation: Quat;
    scale: number;
    /** height of the node's origin above the model's ground at rest: a wheel's radius */
    radius: number;
}

export interface Rig {
    nodes: RigNode[];
    /** the rig node each glTF primitive (and so each entity) hangs from */
    primitiveNodes: number[];
}

/** The posable node tree of a loaded model. Node scales are taken as uniform. */
export function buildRig(gltf: Pick<Gltf, "nodes" | "primitives">): Rig {
    const globals: Pose[] = [];
    const nodes = gltf.nodes.map((node, i): RigNode => {
        const local: Pose = {
            translation: [...node.translation],
            rotation: [...node.rotation],
            scale: node.scale[0],
        };
        const global = node.parent < 0 ? local : compose(globals[node.parent]!, local);
        globals[i] = global;
        return { name: node.name, parent: node.parent, ...local, radius: global.translation[1] };
    });
    return { nodes, primitiveNodes: gltf.primitives.map((p) => p.nodeIndex) };
}

/** The loaded models, shared with the buildings. */
export const VehicleAssets = ModelAssets;

