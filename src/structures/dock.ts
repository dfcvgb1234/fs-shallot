import type { Color } from "../boxes";
import type { Grain } from "../fields/crop-types";
import type { Point2 } from "../fields/geometry";
import type { Waypoint } from "../vehicles/vehicle";
import { Structure, type StructurePart } from "./structure";

const CONCRETE: Color = [0.5, 0.48, 0.44];
const SHADE: Color = [0.1, 0.08, 0.07];
const DARK_STEEL: Color = [0.33, 0.36, 0.39];

/** A building that vehicles reverse up to, one at a time, to load or unload. */
export abstract class Dock extends Structure {
    /** room for a trailer to line up and reverse */
    override readonly yard: number = 24;

    /** z where a docked vehicle's back end is */
    protected abstract get stopZ(): number;
    /** what it backs up to, e.g. "the silo's grate" */
    abstract get spot(): string;

    /** Where a vehicle is clear of the building, in line with it: its approach starts and its way out ends here. */
    apron(length: number, towed: number): Point2 {
        return this.toWorld(0, this.dockZ(length, towed) + 10);
    }

    /** Waypoints to reverse up to it, coming in from `from`'s side and around the building if it is behind. */
    dock(from: Point2, length: number, towed: number): Waypoint[] {
        const [lx, lz] = this.toLocal(...from);
        const side = lx < 0 ? -1 : 1;
        const at = this.dockZ(length, towed);
        const path = this.reverseTo(0, at, at + 10, side * 5, length, towed, this.spot);
        if (lz > at) return path;
        const [x, z] = this.toWorld(this.clearX(side), -4);
        return [{ x, z, why: `Go round the ${this.label.toLowerCase()} to its front` }, ...path];
    }

    /** How far to a side (1 or −1) a vehicle has to go to pass the building. */
    protected clearX(side: number): number {
        return side * (this.width / 2 + 6.5);
    }

    /** z of a docked vehicle's middle. */
    private dockZ(length: number, towed: number): number {
        return this.stopZ + length / 2 + towed;
    }
}

/** A building with a grate in front of it that vehicles tip grain onto. */
export abstract class GrainDock extends Dock {
    /** liters per second the grate takes */
    readonly drainRate: number = 300;

    /** liters lying on the grate, and of which crop */
    heap = 0;
    heapCrop: Grain = "wheat";

    /** Liters it can still take. */
    abstract get room(): number;

    /** Whether it takes a grain, which it doesn't mix with another. */
    abstract accepts(crop: Grain): boolean;

    /** Take in grain that ran through the grate. */
    protected abstract take(liters: number, crop: Grain): void;

    /** Whether grain can be tipped now: what lies on the grate has to be the same. */
    clearFor(crop: Grain): boolean {
        return this.heap <= 0 || this.heapCrop === crop;
    }

    /** Tip grain onto the grate. */
    receive(liters: number, crop: Grain): void {
        this.heap += liters;
        this.heapCrop = crop;
    }

    /** the middle of the grate */
    get grateZ(): number {
        return this.depth / 2 + 1.2;
    }

    /** Let grain on the grate drain away. */
    drain(seconds: number): void {
        // A small heap runs off slower, so it dwindles rather than vanishing.
        const down = Math.min(this.heap, Math.max(5, Math.min(this.drainRate, this.heap)) * seconds);
        this.heap -= down;
        if (down > 0) this.take(down, this.heapCrop);
    }

    /** Just short of the grate, so the grain lands on it. */
    protected get stopZ(): number {
        return this.grateZ + 0.7;
    }

    get spot(): string {
        return `the ${this.kind}'s grate`;
    }

    /** The grate, in a concrete apron. */
    protected grate(): StructurePart[] {
        const parts: StructurePart[] = [
            { offset: [0, -1.06, this.grateZ - 0.5], size: [3.6, 2, 2.7], color: CONCRETE },
            { offset: [0, -0.05, this.grateZ], size: [3, 0.06, 1.7], color: SHADE },
        ];
        for (let x = -1.4; x < 1.5; x += 0.2) parts.push({ offset: [x, -0.02, this.grateZ], size: [0.05, 0.06, 1.7], color: DARK_STEEL });
        return parts;
    }
}
