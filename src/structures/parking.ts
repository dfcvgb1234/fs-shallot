import type { Color } from "../boxes";
import type { Point2 } from "../fields/geometry";
import { SHOP } from "../vehicles/models";
import type { Vehicle, Waypoint } from "../vehicles/vehicle";
import { CLEARANCE } from "./avoid";
import type { BayFilter } from "./filter";
import { gableRoof, Structure, type StructurePart } from "./structure";

/** A vehicle or implement bought and paid for, on its way. */
export interface VehicleOrder {
    Model: new () => Vehicle;
    cost: number;
    /** game time it is delivered at, seconds */
    arrives: number;
    /** the loan it was bought on, if any */
    loan?: number;
}

/**
 * Base class of what machines are kept in: a row of bays, open at the front. A machine parks in a bay facing out,
 * and leaves and comes back through the apron in front of it. Implements stand in bays of their own, their drawbar
 * to the front, where a tractor backs up to them. A combine's header stands with its back to the front, where the
 * combine drives up to it.
 */
export abstract class Parking extends Structure {
    abstract readonly bayCount: number;
    /** meters across one bay */
    abstract readonly bayWidth: number;
    /** meters a machine can be high, or Infinity in the open */
    abstract readonly clearHeight: number;

    /** the vehicle or implement that belongs in each bay, there or out working */
    bays: (Vehicle | null)[] = [];
    /** what is on order for each bay */
    orders: (VehicleOrder | null)[] = [];
    /** what may be kept in each bay */
    filters: BayFilter[] = [];

    /** Give every bay its place in the lists; for constructors, once `bayCount` is known. */
    protected empty(): void {
        const each = <T>(value: T) => Array.from({ length: this.bayCount }, () => value);
        this.bays = each(null);
        this.orders = each(null);
        this.filters = each(null);
    }

    /** Index of the first bay that is empty and not kept for something on order, or −1. */
    freeBay(): number {
        return this.bays.findIndex((v, i) => v === null && this.orders[i] === null);
    }

    /** Where a machine stands in bay i: its middle, and the heading facing out. */
    bayPose(i: number): { at: Point2; heading: number } {
        return { at: this.toWorld(this.bayX(i), 0), heading: this.heading };
    }

    /** The corners of bay i in the world. */
    bayOutline(i: number): Point2[] {
        const [x, w, d] = [this.bayX(i), this.bayWidth / 2, this.depth / 2];
        return [this.toWorld(x - w, -d), this.toWorld(x + w, -d), this.toWorld(x + w, d), this.toWorld(x - w, d)];
    }

    /** Which bay a ground point is in, or −1. */
    bayAt(x: number, z: number): number {
        if (!this.contains(x, z)) return -1;
        const [lx] = this.toLocal(x, z);
        return Math.min(this.bayCount - 1, Math.max(0, Math.floor((lx + this.width / 2) / this.bayWidth)));
    }

    /** The point in front of bay i, lined up with it, where trips start and end. */
    apron(i: number, length = 12, towed = 0): Point2 {
        return this.toWorld(this.bayX(i), this.outside(length, towed));
    }

    /** Waypoints out of bay i to its apron, for a vehicle of `length`. */
    leaveBay(i: number, length: number, towed = 0): Waypoint[] {
        const [x, z] = this.apron(i, length, towed);
        return [{ x, z, maxSpeed: 3, why: `Drive out of ${this.spot(i)}` }];
    }

    /**
     * Waypoints from anywhere near the apron back into bay i, facing out: swing out past the apron, then
     * reverse straight in, until the vehicle's middle is `forward` meters ahead of the bay's.
     */
    enterBay(i: number, length: number, towed = 0, forward = 0): Waypoint[] {
        return this.reverseTo(this.bayX(i), forward, this.outside(length, towed), this.bayWidth * 0.6, length, towed, this.spot(i));
    }

    /**
     * Waypoints from anywhere in front straight into bay i, front first, until the vehicle's middle is `stand` meters
     * ahead of the bay's. It is lined up where what sticks out `front` meters before it is still clear of the bay.
     */
    driveInto(i: number, stand: number, front: number): Waypoint[] {
        const x = this.bayX(i);
        const point = (z: number, maxSpeed: number, why: string): Waypoint => {
            const [wx, wz] = this.toWorld(x, z);
            return { x: wx, z: wz, maxSpeed, why };
        };
        const out = this.outsideFront(front);
        return [point(out + 8, 4, `Swing in front of ${this.spot(i)}`), point(out, 3, `Line up with ${this.spot(i)}`), point(stand, 2, `Drive up to ${this.spot(i)}`)];
    }

    /** Waypoints for a vehicle that drove into bay i front first to back out, and round until it stands across the front. */
    backOut(i: number, front: number): Waypoint[] {
        const [x, out, r] = [this.bayX(i), this.outsideFront(front), 9];
        const path: Point2[] = [this.toWorld(x, out)];
        for (const a of [0.4, 0.8, 1.2, Math.PI / 2]) path.push(this.toWorld(x + r * (1 - Math.cos(a)), out + r * Math.sin(a)));
        return path.map(([wx, wz], k): Waypoint => ({ x: wx, z: wz, reverse: true, why: k ? "Back round to turn away" : `Back straight out of ${this.spot(i)}` }));
    }

    /** How far out a vehicle can turn with something that reaches `front` meters ahead of it. */
    private outsideFront(front: number): number {
        return this.depth / 2 + front + CLEARANCE;
    }

    /** What a bay is called in the reasons for waypoints. */
    private spot(i: number): string {
        return this.bayCount > 1 ? `bay ${i + 1}` : "the parking space";
    }

    /** How far out a vehicle is clear of the building, and of those beside it as it swings in. */
    private outside(length: number, towed: number): number {
        return this.depth / 2 + towed + Math.max(length * 0.6 + 2, length * 0.3 + CLEARANCE + 0.5);
    }

    private bayX(i: number): number {
        return -this.width / 2 + (i + 0.5) * this.bayWidth;
    }
}

const SLAB: Color = [0.5, 0.48, 0.44];
const LINE: Color = [0.92, 0.9, 0.84];
const POST: Color = [0.33, 0.21, 0.12];
const WALL: Color = [0.42, 0.29, 0.18];
const ROOF: Color = [0.2, 0.21, 0.23];

/** A single parking space. Spaces stand side by side in rows without a gap. */
export abstract class ParkingSpace extends Parking {
    readonly bayCount = 1;
    override readonly yard: number = 24;

    get bayWidth(): number {
        return this.width;
    }

    constructor() {
        super();
        this.empty();
    }

    /** On the highest ground under it: nothing hides grass that comes through the slab. */
    protected override floorOn(samples: readonly number[]): number {
        return Math.max(...samples) + 0.08;
    }

    /** A slab that reaches into the ground, with a painted line down both sides and a stop at the back. */
    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const side = (x: number): StructurePart => ({ offset: [x * (w / 2 - 0.08), 0.01, 0], size: [0.14, 0.03, d - 0.3], color: LINE });
        return [
            { offset: [0, -1, 0], size: [w, 2, d], color: SLAB },
            side(-1),
            side(1),
            { offset: [0, 0.07, -d / 2 + 0.3], size: [w * 0.5, 0.14, 0.18], color: LINE },
        ];
    }

    /** Posts, a back wall and a roof with its ridge along the row, so that covered spaces in a row share one roof. */
    protected cover(): StructurePart[] {
        const { width: w, depth: d, clearHeight } = this;
        const h = clearHeight + 0.3;
        const parts: StructurePart[] = [{ offset: [0, h / 2, -d / 2 + 0.08], size: [w, h, 0.12], color: WALL }];
        for (const x of [-1, 1])
            for (const z of d > 10 ? [-1, 0, 1] : [-1, 1])
                parts.push({ offset: [x * (w / 2 - 0.1), h / 2, z * (d / 2 - 0.15)], size: [0.2, h, 0.2], color: POST });
        for (const z of [-1, 1]) parts.push({ offset: [0, h - 0.12, z * (d / 2 - 0.15)], size: [w, 0.24, 0.16], color: POST });
        return [...parts, ...gableRoof({ width: w, depth: d, y: h, rise: d * 0.13, wall: WALL, roof: ROOF, eaves: 0.3 }, 0.1)];
    }
}

/** Room for a tractor, a support vehicle or an implement, in the open. */
export class SmallSpace extends ParkingSpace {
    readonly kind: "parking-small" | "carport-small" = "parking-small";
    readonly label: string = "Small space";
    readonly width = 7;
    readonly depth = 8;
    readonly clearHeight: number = Infinity;
}

/** Room for any machine, in the open. */
export class LargeSpace extends ParkingSpace {
    readonly kind: "parking-large" | "carport-large" = "parking-large";
    readonly label: string = "Large space";
    readonly width = 7.5;
    readonly depth = 14;
    readonly clearHeight: number = Infinity;
}

/** Room for a combine's header, in the open: wide, and set to headers until told otherwise. */
export class HeaderSpace extends ParkingSpace {
    readonly kind = "parking-header" as const;
    readonly label = "Header space";
    readonly width = 14;
    readonly depth = 7;
    readonly clearHeight = Infinity;
    override readonly yard = 28;

    constructor() {
        super();
        this.filters = [new Set(SHOP.map((Model) => new Model()).filter((v) => v.category === "header").map((v) => v.model))];
    }
}

export class SmallCarport extends SmallSpace {
    override readonly kind = "carport-small";
    override readonly label = "Small covered space";
    override readonly clearHeight = 3.3;
    override parts(): StructurePart[] {
        return [...super.parts(), ...this.cover()];
    }
}

export class LargeCarport extends LargeSpace {
    override readonly kind = "carport-large";
    override readonly label = "Large covered space";
    override readonly clearHeight = 5;
    override parts(): StructurePart[] {
        return [...super.parts(), ...this.cover()];
    }
}

/** The kinds of single space, in the build menu's order. */
export const PARKING_SPACES = [SmallSpace, LargeSpace, HeaderSpace, SmallCarport, LargeCarport] as const;
