import type { Color } from "../boxes";
import type { Point2 } from "../fields/geometry";
import { Harvester, Header, Implement } from "../vehicles/categories";
import { isLoader } from "../vehicles/loaders";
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

/** Meters across a machine, and from its middle to its back, with a header that stays on. */
function sizeOf(vehicle: Vehicle): { width: number; back: number } {
    if (vehicle instanceof Harvester && !vehicle.detachable) return { width: Math.max(vehicle.width, vehicle.harvestWidth), back: vehicle.reach / 2 };
    return { width: vehicle.width, back: vehicle.length / 2 };
}

/**
 * Base class of what machines are kept in: a row of bays, open at the front. A machine parks in a bay facing out,
 * and leaves and comes back through the apron in front of it. Implements stand in bays of their own, their drawbar
 * to the front, where a tractor backs up to them.
 */
export abstract class Parking extends Structure {
    abstract readonly bayCount: number;
    /** meters across one bay */
    abstract readonly bayWidth: number;
    /** meters a machine can be high, or Infinity in the open */
    abstract readonly clearHeight: number;
    /** whether it stands in rows, side by side with others without a gap */
    readonly inRows: boolean = false;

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

    /** How far ahead of the building's middle a machine stands in bay i. */
    standsAt(_i: number, _vehicle: Vehicle): number {
        return 0;
    }

    /** Where a machine stands in bay i, or whatever does without one: its middle, and the heading facing out. */
    bayPose(i: number, vehicle?: Vehicle): { at: Point2; heading: number } {
        return { at: this.toWorld(this.bayX(i), vehicle ? this.standsAt(i, vehicle) : 0), heading: this.heading };
    }

    /** From where to where bay i goes, front to back, ahead of the building's middle. */
    protected bayReach(_i: number): readonly [back: number, front: number] {
        return [-this.depth / 2, this.depth / 2];
    }

    /** The corners of bay i in the world. */
    bayOutline(i: number): Point2[] {
        const [x, w] = [this.bayX(i), this.bayWidth / 2];
        const [back, front] = this.bayReach(i);
        return [this.toWorld(x - w, back), this.toWorld(x + w, back), this.toWorld(x + w, front), this.toWorld(x - w, front)];
    }

    /** What bay i is called on the building's card. */
    bayName(i: number): string {
        return `Bay ${i + 1}`;
    }

    /** Whether the player says what bay i is for. */
    filterable(_i: number): boolean {
        return true;
    }

    /** The bay that what is kept with a machine in bay i is in, or null. */
    partnerOf(_i: number): number | null {
        return null;
    }

    /** Whether bay i has room for a machine, drawbar and a header that stays on included. A header, and a combine that tows one, need a combine parking. */
    holds(_i: number, vehicle: Vehicle): boolean {
        if (vehicle instanceof Header || (vehicle instanceof Harvester && vehicle.detachable)) return false;
        const { width, back } = sizeOf(vehicle);
        const front = vehicle instanceof Implement ? Math.max(back, vehicle.drawbar[2]) : isLoader(vehicle) ? Math.max(back, vehicle.digsAt) : back;
        return width + 0.5 <= this.bayWidth && Math.max(back, front) + 0.1 <= this.depth / 2 && vehicle.height + 0.2 <= this.clearHeight;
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

    /** What a bay is called in the reasons for waypoints. */
    protected spot(i: number): string {
        return this.bayCount > 1 ? `bay ${i + 1}` : "the parking space";
    }

    /** How far out a vehicle is clear of the building, and of those beside it as it swings in. */
    protected outside(length: number, towed: number): number {
        return this.depth / 2 + towed + Math.max(length * 0.6 + 2, length * 0.3 + CLEARANCE + 0.5);
    }

    protected bayX(i: number): number {
        return -this.width / 2 + (i + 0.5) * this.bayWidth;
    }
}

const SLAB: Color = [0.5, 0.48, 0.44];
const LINE: Color = [0.92, 0.9, 0.84];
const POST: Color = [0.33, 0.21, 0.12];
const WALL: Color = [0.42, 0.29, 0.18];
const ROOF: Color = [0.2, 0.21, 0.23];

/** A slab that reaches into the ground, with painted lines along both sides and between its places, and a stop at the back of each. */
function pavement(w: number, d: number, places: number): StructurePart[] {
    const line = (x: number): StructurePart => ({ offset: [x, 0.01, 0], size: [0.14, 0.03, d - 0.3], color: LINE });
    const each = w / places;
    return [
        { offset: [0, -1, 0], size: [w, 2, d], color: SLAB },
        line(-w / 2 + 0.08),
        ...Array.from({ length: places - 1 }, (_, i) => line(-w / 2 + (i + 1) * each)),
        line(w / 2 - 0.08),
        ...Array.from({ length: places }, (_, i): StructurePart => ({ offset: [-w / 2 + (i + 0.5) * each, 0.07, -d / 2 + 0.3], size: [each * 0.5, 0.14, 0.18], color: LINE })),
    ];
}

/** A single parking space. Spaces stand side by side in rows without a gap. */
export abstract class ParkingSpace extends Parking {
    readonly bayCount = 1;
    override readonly inRows = true;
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
        return pavement(this.width, this.depth, 1);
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

/** Room for a tractor or an implement, in the open. */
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

/** Meters that a machine keeps from the back and the front of a combine parking. */
const END_GAP = 0.45;
/** The longest wagon there is with its header, from the drawbar eye to its back. */
const WAGON = Math.max(...SHOP.map((Model) => new Model()).map((v) => (v instanceof Header ? behindEye(v) : 0)));

/** Meters a header on its wagon reaches behind the drawbar eye. */
function behindEye({ wagon, width }: Header): number {
    return wagon.drawbar[2] + Math.max(wagon.length, width) / 2;
}

/** The combines whose headers come off: names of the models. */
const TOWING = SHOP.map((Model) => new Model()).filter((v) => v instanceof Harvester && v.detachable).map((v) => v.model);

/**
 * Room for two combines, each with its header on the wagon behind it, in the open. What is in the two is a bay each:
 * a combine in the even ones, and its header in the one after that.
 */
export class CombineParking extends Parking {
    readonly kind: "combine-parking" | "combine-barn" = "combine-parking";
    readonly label: string = "Combine parking";
    readonly bayCount = 4;
    readonly bayWidth = 6.5;
    readonly width = 13;
    readonly depth = 27;
    readonly clearHeight: number = Infinity;
    override readonly inRows: boolean = true;
    /** room to back the wagon in */
    override readonly yard = 40;

    constructor() {
        super();
        this.empty();
        // The small ones would do with less: they come here when they are told to.
        this.filters = this.filters.map((_, i) => (this.forHeader(i) ? null : new Set(TOWING)));
    }

    private forHeader(i: number): boolean {
        return i % 2 === 1;
    }

    /** How far ahead of the middle a combine's pin is, with the wagon's drawbar on it. */
    private get pinAt(): number {
        return -this.depth / 2 + END_GAP + WAGON;
    }

    /** Whatever its length, a combine has its pin in the same place, and so has a wagon its drawbar. */
    override standsAt(i: number, vehicle: Vehicle): number {
        if (vehicle instanceof Header) return this.pinAt - vehicle.wagon.drawbar[2];
        if (vehicle instanceof Harvester && vehicle.detachable) return this.pinAt - vehicle.pin[2];
        // One without a wagon stands at the front.
        return this.depth / 2 - 0.2 - sizeOf(vehicle).back;
    }

    override bayPose(i: number, vehicle?: Vehicle): { at: Point2; heading: number } {
        if (vehicle) return super.bayPose(i, vehicle);
        const [back, front] = this.bayReach(i);
        return { at: this.toWorld(this.bayX(i), (back + front) / 2), heading: this.heading };
    }

    protected override bayReach(i: number): readonly [number, number] {
        return this.forHeader(i) ? [-this.depth / 2, this.pinAt] : [this.pinAt, this.depth / 2];
    }

    override bayAt(x: number, z: number): number {
        if (!this.contains(x, z)) return -1;
        const [lx, lz] = this.toLocal(x, z);
        return (lx < 0 ? 0 : 2) + (lz < this.pinAt ? 1 : 0);
    }

    override bayName(i: number): string {
        const bay = `Bay ${Math.floor(i / 2) + 1}`;
        return this.forHeader(i) ? `${bay}, header` : bay;
    }

    /** What is behind a combine is always its header. */
    override filterable(i: number): boolean {
        return !this.forHeader(i);
    }

    override partnerOf(i: number): number {
        return this.forHeader(i) ? i - 1 : i + 1;
    }

    override holds(i: number, vehicle: Vehicle): boolean {
        if (vehicle.height + 0.2 > this.clearHeight) return false;
        // On its wagon a header is as wide as it is long.
        if (vehicle instanceof Header) return this.forHeader(i) && vehicle.length + 0.5 <= this.bayWidth && behindEye(vehicle) <= WAGON;
        if (!(vehicle instanceof Harvester) || this.forHeader(i)) return false;
        const { width, back } = sizeOf(vehicle);
        return width + 0.5 <= this.bayWidth && this.standsAt(i, vehicle) + back + 0.1 <= this.depth / 2 && this.standsAt(i, vehicle) - back >= this.pinAt - 1;
    }

    /** Backing in takes so long that the wagon comes into line on the way: it needs no run up for that. */
    override enterBay(i: number, length: number, towed = 0, forward = 0): Waypoint[] {
        return this.reverseTo(this.bayX(i), forward, this.outside(length, towed), this.bayWidth, length, towed, this.spot(i), towed * 0.25);
    }

    protected override spot(i: number): string {
        return `bay ${Math.floor(i / 2) + 1}`;
    }

    protected override bayX(i: number): number {
        return -this.width / 2 + (Math.floor(i / 2) + 0.5) * this.bayWidth;
    }

    protected override floorOn(samples: readonly number[]): number {
        return Math.max(...samples) + 0.08;
    }

    parts(): StructurePart[] {
        return pavement(this.width, this.depth, 2);
    }
}

/** The kinds of space in the open or under a roof of their own, in the build menu's order. */
export const PARKING_SPACES = [SmallSpace, LargeSpace, SmallCarport, LargeCarport, CombineParking] as const;
