import type { World } from "@dylanebert/shallot";
import type { Color } from "../boxes";
import type { Point2 } from "../fields/geometry";
import { rayBox } from "../picking";
import { heightAt, shownMap } from "../terrain";
import { axisAngle, compose, IDENTITY, type Pose, type Quat, type Vec3 } from "../vehicles/rig";
import type { RigNode, Waypoint } from "../vehicles/vehicle";

/** The kinds of structure; each has a class (see `./barn`, `./parking`, `./farm` and `../production/buildings`). */
export type StructureKind =
    | "vehicle-barn"
    | "parking-small"
    | "parking-large"
    | "combine-parking"
    | "combine-barn"
    | "carport-small"
    | "carport-large"
    | "farmhouse"
    | "workers-cabin"
    | "livestock-barn"
    | "shed"
    | "greenhouse"
    | "silo"
    | "flat-storage"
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

/**
 * Base class for anything built on the map. Subclasses give the footprint (`width` across, `depth` front
 * to back) and the parts it is drawn with. A structure stands level at the mean ground height under its
 * footprint, on a plinth that hides small slopes.
 *
 * It is plain state: `src/view/structures` draws it. With an `asset` a finished building is drawn from that glTF model instead of its parts, which stay what it looks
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
    /** floor height, set by `settle` */
    floor = 0;
    /** drawn translucent green or red, for placing */
    ghost: { valid: boolean; planned?: boolean } | null = null;
    /** how much of it stands, 0 to 1, while it is being built; null once finished */
    construction: number | null = null;
    /** came with the map: nobody's to pull down */
    public = false;
    /** the loan it was built on, if any */
    loan?: number;

    abstract parts(): StructurePart[];

    /** What there is in it that vehicles go to by itself, each a dock and maybe a store of its own; none for most, which are that themselves. */
    get sections(): readonly Structure[] {
        return [];
    }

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
     * `swing` how far to the side it comes from, and `spot` what the end is called. A trailer needs a straight run to come into line first, of `straight` meters.
     */
    protected reverseTo(x: number, z: number, out: number, swing: number, length: number, towed: number, spot: string, straight = towed * 2): Waypoint[] {
        const at = (lx: number, lz: number) => {
            const [wx, wz] = this.toWorld(lx, lz);
            return { x: wx, z: wz };
        };
        const run = towed ? [at(x, out + length), at(x, out + length + straight)] : [at(x, out + length * 0.8)];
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

    /** Changes when what `parts`, `nodeMotion` or `nodeScale` return does, for it to be drawn anew. */
    get look(): number {
        return 0;
    }

    /** Turn of a node of the model from rest, or null. */
    nodeMotion(_node: RigNode): Quat | null {
        return null;
    }

    /** How much larger than it was made a node of the model is drawn along each axis, or null. What is on it isn't. */
    nodeScale(_node: RigNode): Vec3 | null {
        return null;
    }

    /** How high the floor lies, given the ground's heights under it. */
    protected floorOn(samples: readonly number[]): number {
        return samples.reduce((a, b) => a + b, 0) / samples.length + 0.15;
    }

    /** Stand on the ground there is now. */
    settle(world: World): this {
        this.floor = Math.max(0, this.floorOn(this.groundSamples(world)));
        return this;
    }

    /** The structure's frame in the world, on its floor. */
    pose(): Pose {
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

    /** The parts there are so far: all of them, or while it is being built the lowest ones. */
    standing(parts: readonly StructurePart[]): Set<number> {
        const order = parts.map((_, i) => i);
        if (this.construction === null) return new Set(order);
        order.sort((a, b) => parts[a]!.offset[1] - parts[b]!.offset[1]);
        return new Set(order.slice(0, 1 + Math.floor(this.construction * (parts.length - 1))));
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
