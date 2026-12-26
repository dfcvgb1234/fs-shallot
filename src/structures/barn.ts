import type { Color } from "../boxes";
import type { Point2 } from "../fields/geometry";
import { axisAngle } from "../vehicles/rig";
import type { Vehicle, Waypoint } from "../vehicles/vehicle";
import { Structure, type StructurePart } from "./structure";

const WALL: Color = [0.55, 0.12, 0.08];
const TRIM: Color = [0.92, 0.9, 0.84];
const ROOF: Color = [0.2, 0.21, 0.23];
const FLOOR: Color = [0.62, 0.6, 0.56];

/** A vehicle bought and paid for, on its way. */
export interface VehicleOrder {
    Model: new () => Vehicle;
    cost: number;
    /** game time it is delivered at, seconds */
    arrives: number;
}

/**
 * An open-front machine shed with a row of bays. Bought vehicles park in a bay facing out, and leave and
 * come back through the apron in front of it.
 */
export class VehicleBarn extends Structure {
    readonly kind = "vehicle-barn" as const;
    readonly label = "Vehicle barn";
    readonly bayCount = 4;
    /** meters across one bay */
    readonly bayWidth = 7.5;
    readonly width = this.bayCount * this.bayWidth;
    readonly depth = 16;
    /** wall height at the eaves */
    readonly wallHeight = 5.5;
    readonly roofRise = 3;
    /** room for a combine to pull out and reverse back in */
    override readonly yard = 24;

    /** the vehicle parked in (or belonging to) each bay */
    bays: (Vehicle | null)[] = Array.from({ length: this.bayCount }, () => null);
    /** the vehicle on order for each bay */
    orders: (VehicleOrder | null)[] = Array.from({ length: this.bayCount }, () => null);
    /** trailers on order; each goes to a tractor here that has none */
    trailerOrders: VehicleOrder[] = [];

    parts(): StructurePart[] {
        const w = this.width;
        const d = this.depth;
        const h = this.wallHeight;
        const wall = 0.3;
        const parts: StructurePart[] = [
            // Concrete floor on a plinth that reaches into the ground.
            { offset: [0, -1, 0], size: [w + 1, 2, d + 1], color: FLOOR },
            // Back and side walls; the front is open.
            { offset: [0, h / 2, -d / 2 + wall / 2], size: [w, h, wall], color: WALL },
            { offset: [w / 2 - wall / 2, h / 2, 0], size: [wall, h, d], color: WALL },
            { offset: [-w / 2 + wall / 2, h / 2, 0], size: [wall, h, d], color: WALL },
            // Beam across the front, and posts between the bays.
            { offset: [0, h - 0.35, d / 2 - 0.25], size: [w, 0.7, 0.45], color: TRIM },
        ];
        for (let i = 0; i <= this.bayCount; i++)
            parts.push({
                offset: [-w / 2 + i * this.bayWidth, h / 2, d / 2 - 0.25],
                size: [0.45, h, 0.45],
                color: TRIM,
            });
        // Gables over the side walls, and the two roof slopes from the eaves (with overhang) to the ridge.
        for (const side of [-1, 1])
            parts.push({ offset: [side * (w / 2 - wall / 2), h, 0], size: [wall, this.roofRise, d], color: WALL, shape: "prism" });
        const run = d / 2 + 0.8;
        const slope = Math.hypot(run, this.roofRise);
        const pitch = Math.atan2(this.roofRise, run);
        for (const side of [-1, 1])
            parts.push({
                offset: [0, h + this.roofRise / 2 + 0.15, (side * run) / 2],
                size: [w + 1.2, 0.25, slope],
                color: ROOF,
                rotation: axisAngle([1, 0, 0], side * pitch),
            });
        return parts;
    }

    /** Index of the first bay that is empty and not kept for a vehicle on order, or −1. */
    freeBay(): number {
        return this.bays.findIndex((v, i) => v === null && this.orders[i] === null);
    }

    /**
     * Where a vehicle parks in bay i: its center, and the heading facing out. One towing a trailer `towed`
     * meters long stands further forward, so both are inside.
     */
    bayPose(i: number, towed = 0): { at: Point2; heading: number } {
        return { at: this.toWorld(this.bayX(i), towed / 2), heading: this.heading };
    }

    /** The point in front of bay i, lined up with it, where trips start and end. */
    apron(i: number, length = 12, towed = 0): Point2 {
        return this.toWorld(this.bayX(i), this.outside(length, towed));
    }

    /** Waypoints out of bay i to its apron, for a vehicle of `length`. */
    leaveBay(i: number, length: number, towed = 0): Waypoint[] {
        const [x, z] = this.apron(i, length, towed);
        return [{ x, z, maxSpeed: 3, why: `Drive out of bay ${i + 1}` }];
    }

    /**
     * Waypoints from anywhere near the apron back into bay i, facing out: swing out past the apron, then
     * reverse straight in, until the vehicle's middle is `forward` meters ahead of the bay's.
     */
    enterBay(i: number, length: number, towed = 0, forward = towed / 2): Waypoint[] {
        return this.reverseTo(this.bayX(i), forward, this.outside(length, towed), this.bayWidth * 0.6, length, towed, `bay ${i + 1}`);
    }

    /** How far out a vehicle is clear of the barn. */
    private outside(length: number, towed: number): number {
        return this.depth / 2 + length * 0.6 + 2 + towed;
    }

    private bayX(i: number): number {
        return -this.width / 2 + (i + 0.5) * this.bayWidth;
    }
}
