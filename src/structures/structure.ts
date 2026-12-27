import { Meshes, type MeshHandle, MeshInstance, MeshMaterial, Transform, type World } from "@dylanebert/shallot";
import { ModelAssets } from "../assets";
import { boxMaterial, type Color, setMaterial } from "../boxes";
import type { Point2 } from "../fields/geometry";
import { rayBox } from "../picking";
import { heightAt, shownMap } from "../terrain";
import { axisAngle, compose, IDENTITY, multiply, type Pose, type Quat, type Vec3 } from "../vehicles/rig";
import { buildRig, type Rig, type RigNode, type Waypoint } from "../vehicles/vehicle";

/** The kinds of structure; each has a class (see `./barn`, `./parking`, `./farm` and `../production/buildings`). */
export type StructureKind =
    | "vehicle-barn"
    | "parking-small"
    | "parking-large"
    | "parking-header"
    | "carport-small"
    | "carport-large"
    | "farmhouse"
    | "workers-cabin"
    | "livestock-barn"
    | "shed"
    | "greenhouse"
    | "silo"
    | "hay-shelter"
    | "slurry-tank"
    | "water-tank"
    | "water-pump"
    | "sprinkler"
    | "seed-silo"
    | "fertilizer-silo"
    | "liquid-tank"
    | "seed-plant"
    | "grain-mill"
    | "dairy"
    | "spinnery"
    | "butcher"
    | "sheep-barn"
    | "pigsty"
    | "manure-store"
    | "market";

/**
 * Unit shapes, 1 m along each axis. A box and a cylinder (upright) are centered on their offset; a prism
 * (a gable: base along z, apex up, thickness along x), a cone and a dome stand on it.
 */
export type PartShape = "box" | "prism" | "cylinder" | "cone" | "dome";

/** One piece of a structure's look, in its frame (x left, y up from the floor, z out of the front), sized and turned. */
export interface StructurePart {
    offset: Vec3;
    size: Vec3;
    color: Color;
    rotation?: Quat;
    shape?: PartShape;
    /** below 1 it is see-through, like glass */
    opacity?: number;
}

/** Ghost colors while placing. */
const GHOST_OK: Color = [0.35, 0.85, 0.4];
/** Part of the plan, waiting for it to be confirmed. */
const GHOST_PLANNED: Color = [0.3, 0.6, 0.95];
const GHOST_BAD: Color = [0.9, 0.25, 0.2];
export const GHOST_COLORS = [GHOST_OK, GHOST_PLANNED, GHOST_BAD];
export const GHOST_OPACITY = 0.45;

/**
 * Base class for anything built on the map. Subclasses give the footprint (`width` across, `depth` front
 * to back) and the parts it is drawn with. A structure stands level at the mean ground height under its
 * footprint, on a plinth that hides small slopes.
 *
 * With an `asset` a finished building is drawn from that glTF model instead of its parts, which stay what it looks
 * like while it is placed and built, what is clicked on, and what is drawn when the file is missing.
 */
export abstract class Structure {
    abstract readonly kind: StructureKind;
    /** what the build menu calls it */
    abstract readonly label: string;
    abstract readonly width: number;
    abstract readonly depth: number;
    /** biggest height difference under the footprint it can be built on, meters */
    readonly maxSlope: number = 1.5;
    /** glTF model it is drawn with once it stands, a path under `public/`: meters, x to its left, y up from the floor, z out of the front; or null */
    readonly asset: string | null = null;
    /** meters in front of the building kept clear of trees and bushes */
    readonly yard: number = 0;

    id = 0;
    name = "";
    position: Point2 = [0, 0];
    /** radians around the vertical; 0 has the front facing +z */
    heading = 0;
    /** floor height, set by `sync` */
    floor = 0;
    entities: number[] = [];
    private rig: Rig | null = null;
    private nodePoses: Pose[] = [];
    /** drawn translucent green or red, for placing */
    ghost: { valid: boolean; planned?: boolean } | null = null;
    /** how much of it stands, 0 to 1, while it is being built; null once finished */
    construction: number | null = null;
    /** came with the map: nobody's to pull down */
    public = false;
    /** the loan it was built on, if any */
    loan?: number;

    abstract parts(): StructurePart[];

    /** What is wrong with where it stands that goes for its kind alone, or null (see `placementProblem`). */
    siteProblem(_world: World): string | null {
        return null;
    }

    /** A point in the structure's frame, in the world. */
    toWorld(x: number, z: number): Point2 {
        const sin = Math.sin(this.heading);
        const cos = Math.cos(this.heading);
        return [this.position[0] + x * cos + z * sin, this.position[1] - x * sin + z * cos];
    }

    /** A world point in the structure's frame. */
    toLocal(x: number, z: number): Point2 {
        const dx = x - this.position[0];
        const dz = z - this.position[1];
        const sin = Math.sin(this.heading);
        const cos = Math.cos(this.heading);
        return [dx * cos - dz * sin, dx * sin + dz * cos];
    }

    /**
     * Waypoints for a vehicle of `length` (towing `towed` meters more) to swing out in front of the building
     * and reverse straight back to (x, z), facing out. `out` is the z where it is clear of the building,
     * `swing` how far to the side it comes from, and `spot` what the end is called. A trailer needs a straight run to come into line first.
     */
    protected reverseTo(x: number, z: number, out: number, swing: number, length: number, towed: number, spot: string): Waypoint[] {
        const at = (lx: number, lz: number) => {
            const [wx, wz] = this.toWorld(lx, lz);
            return { x: wx, z: wz };
        };
        const run = towed ? [at(x, out + length), at(x, out + length + towed * 2)] : [at(x, out + length * 0.8)];
        return [
            { ...at(x + swing, out - length * 0.3), maxSpeed: 3, why: `Swing out in front of ${spot}` },
            ...run.map((point, i) => ({
                ...point,
                maxSpeed: 3,
                why: i ? "Pull forward until the trailer is straight" : `Line up with ${spot}`,
            })),
            { ...at(x, out), reverse: true, why: `Reverse toward ${spot}` },
            { ...at(x, z), reverse: true, why: `Reverse into place at ${spot}` },
        ];
    }

    /** The footprint's corners in the world, counter-clockwise from the back right, `margin` further out. */
    footprint(margin = 0): Point2[] {
        const w = this.width / 2 + margin;
        const d = this.depth / 2 + margin;
        return [this.toWorld(-w, -d), this.toWorld(w, -d), this.toWorld(w, d), this.toWorld(-w, d)];
    }

    /** Whether a ground point is on the footprint, grown by `margin`. */
    contains(x: number, z: number, margin = 0): boolean {
        const dx = x - this.position[0];
        const dz = z - this.position[1];
        const sin = Math.sin(this.heading);
        const cos = Math.cos(this.heading);
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;
        return Math.abs(lx) <= this.width / 2 + margin && Math.abs(lz) <= this.depth / 2 + margin;
    }

    /** Whether a ground point is in the yard in front of the building, `margin` wider on each side. */
    inYard(x: number, z: number, margin = 0): boolean {
        const dx = x - this.position[0];
        const dz = z - this.position[1];
        const sin = Math.sin(this.heading);
        const cos = Math.cos(this.heading);
        const front = dx * sin + dz * cos - this.depth / 2;
        return this.yard > 0 && front >= 0 && front <= this.yard && Math.abs(dx * cos - dz * sin) <= this.width / 2 + margin;
    }

    /** Ground heights under the footprint: corners, edge middles and center. */
    groundSamples(world: World): number[] {
        const map = shownMap(world);
        if (!map) return [0];
        const out: number[] = [];
        for (const u of [-0.5, 0, 0.5])
            for (const v of [-0.5, 0, 0.5]) {
                const [x, z] = this.toWorld(u * this.width, v * this.depth);
                out.push(heightAt(map, x, z));
            }
        return out;
    }

    /** Turn of a node of the model from rest, or null. Whatever changes it calls `sync` after. */
    protected nodeMotion(_node: RigNode): Quat | null {
        return null;
    }

    /** How much larger than it was made a node of the model is drawn along each axis, or null. What is on it isn't. */
    protected nodeScale(_node: RigNode): Vec3 | null {
        return null;
    }

    /** Where a node of the model is in the world, or null (no such node, or drawn from its parts). */
    nodePose(name: string): Pose | null {
        const i = this.rig?.nodes.findIndex((node) => node.name === name) ?? -1;
        return this.nodePoses[i] ?? null;
    }

    spawn(world: World): this {
        const gltf = this.asset && !this.ghost && this.construction === null ? world.resource(ModelAssets).models.get(this.asset) : undefined;
        this.rig = gltf ? buildRig(gltf) : null;
        for (const primitive of gltf?.primitives ?? []) {
            const entity = world.create();
            world.add(entity, Transform);
            world.add(entity, MeshInstance, { mesh: primitive.mesh });
            world.add(entity, MeshMaterial, primitive.material);
            this.entities.push(entity);
        }
        if (!gltf) for (const part of this.parts()) {
            const entity = world.create();
            world.add(entity, Transform);
            world.add(entity, MeshInstance, partMesh(world, part.shape));
            world.add(entity, MeshMaterial, this.material(world, part));
            this.entities.push(entity);
        }
        this.sync(world);
        return this;
    }

    private material(world: World, part: StructurePart) {
        if (!this.ghost) return boxMaterial(world, part.color, part.opacity);
        return boxMaterial(world, !this.ghost.valid ? GHOST_BAD : this.ghost.planned ? GHOST_PLANNED : GHOST_OK, GHOST_OPACITY);
    }

    /** Recolor a ghost for its validity. */
    setGhostValid(world: World, valid: boolean): void {
        if (!this.ghost || this.ghost.valid === valid) return;
        this.ghost.valid = valid;
        const parts = this.parts();
        for (let i = 0; i < this.entities.length; i++)
            setMaterial(world, this.entities[i]!, this.material(world, parts[i]!));
    }

    /** How high the floor lies, given the ground's heights under it. */
    protected floorOn(samples: readonly number[]): number {
        return samples.reduce((a, b) => a + b, 0) / samples.length + 0.15;
    }

    /** The structure's frame in the world, on its floor. */
    private pose(): Pose {
        return {
            translation: [this.position[0], this.floor, this.position[1]],
            rotation: axisAngle([0, 1, 0], this.heading),
            scale: 1,
        };
    }

    /**
     * How far along a ray it first meets the building's solid parts, or null. Parts that aren't boxes count
     * as the box around them; translucent ones are seen through.
     */
    rayDistance(origin: Vec3, direction: Vec3): number | null {
        const root = this.pose();
        let nearest: number | null = null;
        const parts = this.parts();
        const standing = this.standing(parts);
        for (const [i, part] of parts.entries()) {
            if (!standing.has(i) || (part.opacity ?? 1) < 1) continue;
            // Prisms, cones and domes stand on their offset; boxes and cylinders are centered on it.
            const upright = part.shape === "prism" || part.shape === "cone" || part.shape === "dome";
            const local: Pose = { translation: part.offset, rotation: part.rotation ?? IDENTITY, scale: 1 };
            const middle: Pose = { translation: [0, upright ? part.size[1] / 2 : 0, 0], rotation: IDENTITY, scale: 1 };
            const distance = rayBox(origin, direction, compose(root, compose(local, middle)), part.size);
            if (distance !== null && distance < (nearest ?? Infinity)) nearest = distance;
        }
        return nearest;
    }

    /** Stand on the ground and write every part's pose. */
    sync(world: World): void {
        const samples = this.groundSamples(world);
        this.floor = Math.max(0, this.floorOn(samples));
        const root = this.pose();
        const transform = world.storage(Transform);
        if (this.rig) {
            const poses: Pose[] = [];
            for (const node of this.rig.nodes) {
                const motion = this.nodeMotion(node);
                poses.push(compose(node.parent < 0 ? root : poses[node.parent]!, { ...node, rotation: motion ? multiply(node.rotation, motion) : node.rotation }));
            }
            this.nodePoses = poses;
            for (const [i, entity] of this.entities.entries()) {
                const node = this.rig.primitiveNodes[i]!;
                const { translation, rotation, scale } = poses[node]!;
                const [x, y, z] = this.nodeScale(this.rig.nodes[node]!) ?? [1, 1, 1];
                transform.translation.set(entity, ...translation);
                transform.rotation.set(entity, ...rotation);
                transform.scale.set(entity, scale * x, scale * y, scale * z);
            }
            return;
        }
        const parts = this.parts();
        const standing = this.standing(parts);
        for (let i = 0; i < this.entities.length; i++) {
            const part = parts[i]!;
            const pose = compose(root, { translation: part.offset, rotation: part.rotation ?? IDENTITY, scale: 1 });
            const entity = this.entities[i]!;
            transform.translation.set(entity, pose.translation[0], standing.has(i) ? pose.translation[1] : -1e4, pose.translation[2]);
            transform.rotation.set(entity, ...pose.rotation);
            transform.scale.set(entity, ...part.size);
        }
    }

    /** The parts there are so far: all of them, or while it is being built the lowest ones. */
    private standing(parts: readonly StructurePart[]): Set<number> {
        const order = parts.map((_, i) => i);
        if (this.construction === null) return new Set(order);
        order.sort((a, b) => parts[a]!.offset[1] - parts[b]!.offset[1]);
        return new Set(order.slice(0, 1 + Math.floor(this.construction * (parts.length - 1))));
    }

    despawn(world: World): void {
        for (const entity of this.entities) world.destroy(entity);
        this.entities = [];
        this.rig = null;
        this.nodePoses = [];
    }
}

/**
 * A gabled roof over a building `width` along x and `depth` along z: both slopes, with eaves, and the gables
 * under them. `y` is the height of the eaves and `rise` that of the ridge above them.
 */
export function gableRoof(
    { width, depth, y, rise, wall, roof, eaves = 0.6 }: {
        width: number;
        depth: number;
        y: number;
        rise: number;
        wall: Color;
        roof: Color;
        eaves?: number;
    },
    thickness = 0.3,
): StructurePart[] {
    const parts: StructurePart[] = [-1, 1].map((side) => ({
        offset: [side * (width / 2 - thickness / 2), y, 0],
        size: [thickness, rise, depth],
        color: wall,
        shape: "prism",
    }));
    const run = depth / 2 + eaves;
    // The slopes rest on the gables, so past the walls they carry on down.
    const drop = (rise / (depth / 2)) * eaves;
    const pitch = Math.atan2(rise + drop, run);
    for (const side of [-1, 1])
        parts.push({
            offset: [0, y + (rise - drop) / 2 + 0.1, (side * run) / 2],
            size: [width + eaves * 1.4, 0.2, Math.hypot(run, rise + drop) + 0.1],
            color: roof,
            rotation: axisAngle([1, 0, 0], side * pitch),
        });
    return parts;
}

/** The shared unit meshes of the parts that aren't boxes. */
export const StructureMeshes = {
    create: () => new Map<PartShape, MeshHandle>(),
};

/** MeshInstance values for a part's shape; a box is the engine's default mesh. */
export function partMesh(world: World, shape: PartShape = "box"): { mesh?: MeshHandle } {
    if (shape === "box") return {};
    const cache = world.resource(StructureMeshes);
    let mesh = cache.get(shape);
    if (!mesh) {
        mesh = world.resource(Meshes).add({ name: `structure ${shape}`, ...(shape === "prism" ? prism() : turned(shape)) });
        cache.set(shape, mesh);
    }
    return { mesh };
}

/** A shape turned around the vertical: its outline from bottom to top, 24 sides, shaded smoothly around. */
export function turned(shape: "cylinder" | "cone" | "dome"): { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> } {
    const sides = 24;
    // Rings as [radius, y, outward normal, upward normal]; each pair of rings is one band.
    type Ring = [r: number, y: number, out: number, up: number];
    const bands: [Ring, Ring][] = [];
    if (shape === "cylinder")
        bands.push(
            [[0, -0.5, 0, -1], [0.5, -0.5, 0, -1]],
            [[0.5, -0.5, 1, 0], [0.5, 0.5, 1, 0]],
            [[0.5, 0.5, 0, 1], [0, 0.5, 0, 1]],
        );
    else if (shape === "cone") {
        const l = Math.hypot(1, 0.5);
        bands.push([[0, 0, 0, -1], [0.5, 0, 0, -1]], [[0.5, 0, 1 / l, 0.5 / l], [0, 1, 1 / l, 0.5 / l]]);
    } else {
        const steps = 6;
        const ring = (i: number): Ring => {
            const a = (i / steps) * (Math.PI / 2);
            const l = Math.hypot(2 * Math.cos(a), Math.sin(a));
            return [Math.cos(a) / 2, Math.sin(a), (2 * Math.cos(a)) / l, Math.sin(a) / l];
        };
        for (let i = 0; i < steps; i++) bands.push([ring(i), ring(i + 1)]);
    }
    const vertices: number[] = [];
    const indices: number[] = [];
    for (const band of bands) {
        const base = vertices.length / 8;
        for (let i = 0; i <= sides; i++) {
            const a = (i / sides) * Math.PI * 2;
            const [sin, cos] = [Math.sin(a), Math.cos(a)];
            for (const [r, y, out, up] of band) vertices.push(sin * r, y, cos * r, 0, sin * out, up, cos * out, 0);
        }
        for (let i = 0; i < sides; i++) {
            const k = base + i * 2;
            if (band[0][0] > 0) indices.push(k, k + 2, k + 1);
            if (band[1][0] > 0) indices.push(k + 1, k + 2, k + 3);
        }
    }
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

/** The gable prism: base 1 deep along z at y 0, apex at y 1, 1 thick along x, centered on x and z. */
function prism(): { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> } {
    // Corners: front/back (z ±0.5) at the base, apex at y 1, each on both sides (x ±0.5).
    const faces: { corners: Vec3[]; normal: Vec3 }[] = [];
    const slope = 1 / Math.hypot(1, 0.5);
    for (const side of [-0.5, 0.5]) {
        const triangle: Vec3[] = [
            [side, 0, -0.5],
            [side, 0, 0.5],
            [side, 1, 0],
        ];
        faces.push({ corners: side > 0 ? triangle : [triangle[0]!, triangle[2]!, triangle[1]!], normal: [Math.sign(side), 0, 0] });
    }
    // Sloped faces (front and back), and the base.
    const quads: { corners: Vec3[]; normal: Vec3 }[] = [
        { corners: [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0], [-0.5, 1, 0]], normal: [0, 0.5 * slope, slope] },
        { corners: [[0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, 0], [0.5, 1, 0]], normal: [0, 0.5 * slope, -slope] },
        { corners: [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5]], normal: [0, -1, 0] },
    ];
    const vertices: number[] = [];
    const indices: number[] = [];
    const push = (corners: Vec3[], normal: Vec3) => {
        const base = vertices.length / 8;
        // Wind each face counter-clockwise seen along -normal (from outside).
        const [a, b, c] = corners as [Vec3, Vec3, Vec3];
        const cross: Vec3 = [
            (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
            (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
        ];
        const flip = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] < 0;
        const ordered = flip ? [...corners].reverse() : corners;
        for (const p of ordered) vertices.push(p[0], p[1], p[2], 0, normal[0], normal[1], normal[2], 0);
        for (let k = 1; k + 1 < ordered.length; k++) indices.push(base, base + k, base + k + 1);
    };
    for (const face of [...faces, ...quads]) push(face.corners, face.normal);
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}
