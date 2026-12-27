import { type Good, GOODS } from "../goods";
import type { Cargo } from "./hold";
import { axisAngle, type Quat } from "./rig";

/** Kilograms a liter of the heaviest grain weighs. */
export const GRAIN_DENSITY = 0.77;

/** The inside of a bed, in its `Bed` node's frame: x across, y up, z forward from the hinge at the back. */
export interface BedSpace {
    /** meters across at the floor and at the brim */
    bottom: number;
    top: number;
    /** meters from the floor to the brim */
    height: number;
    /** z of the tailgate and of the front board */
    from: number;
    to: number;
    /** y of the floor */
    floor: number;
}

/** Radians a bed tips to, and per second on the way up and down. */
const FULL_TIP = 0.85;
const TIP_SPEED = 0.14;
/** Grain starts to slide past this angle, and runs at its full rate from full tip. */
const SLIDE_ANGLE = 0.45;

/** A hinged load bed: the grain or other loose good in it, and the ram that tips it. */
export class TippingBed implements Cargo {
    /** liters in it, and of what: a grain or another loose good */
    load = 0;
    good: Good = "wheat";
    /** the contract the load is for (see ../contracts/state), or 0 for the farm's own */
    contract = 0;
    /** set to raise the bed, clear to lower it */
    raised = false;
    /** radians it is tipped now */
    tip = 0;
    /** liters per second it empties at when fully tipped */
    readonly unloadRate = 400;
    /** liters in it when it began to tip */
    private tippedLoad = 0;

    private readonly inside: () => BedSpace;
    private readonly maxMass: () => number;

    /** Its owner's space and most cargo in kg, asked for when needed, as models override them. */
    constructor(inside: () => BedSpace, maxMass: () => number) {
        this.inside = inside;
        this.maxMass = maxMass;
    }

    get space(): BedSpace {
        return this.inside();
    }

    /** Liters it holds: what fits, or what its axles carry. */
    get capacity(): number {
        const { bottom, top, height, from, to } = this.space;
        return Math.round(Math.min(((bottom + top) / 2) * height * (to - from) * 1000, this.maxMass() / GRAIN_DENSITY));
    }

    get room(): number {
        return Math.max(0, this.capacity - this.load);
    }

    get amount(): number {
        return this.load;
    }

    capacityOf(good: Good): number {
        return GOODS[good].carried === "bulk" ? this.capacity : 0;
    }

    roomFor(good: Good): number {
        return this.load > 0 && this.good !== good ? 0 : Math.max(0, this.capacityOf(good) - this.load);
    }

    put(good: Good, amount: number): number {
        const fits = Math.min(amount, this.roomFor(good));
        if (fits <= 0) return 0;
        if (this.load <= 0) this.contract = 0;
        this.good = good;
        this.load += fits;
        return fits;
    }

    take(amount: number): number {
        const there = Math.max(0, Math.min(amount, this.load));
        this.load -= there;
        return there;
    }

    /** Liters per second running out over the tailgate now, were there enough grain. */
    get flow(): number {
        return this.unloadRate * Math.max(0, Math.min(1, (this.tip - SLIDE_ANGLE) / (FULL_TIP - SLIDE_ANGLE)));
    }

    /** How much of the bed's length the grain covers: it runs down to the tailgate as the bed tips. */
    get spread(): number {
        if (this.tip === 0 || this.tippedLoad === 0) return 1;
        const left = this.load / this.tippedLoad;
        return Math.max(0.15, 1 - Math.min(1, this.tip / FULL_TIP) * (1 - left));
    }

    /** Lower at once. */
    reset(): void {
        this.raised = false;
        this.tip = 0;
    }

    tick(step: number): void {
        if (this.tip === 0) this.tippedLoad = this.load;
        const change = TIP_SPEED * step;
        this.tip = Math.max(0, Math.min(FULL_TIP, this.tip + (this.raised ? change : -change)));
    }

    /** The bed turns about its hinge; the tailgate keeps hanging down, pushed out a little by the grain. */
    nodeMotion(name: string): Quat | null {
        if (name === "Bed") return axisAngle([1, 0, 0], -this.tip);
        if (name === "Tailgate") return axisAngle([1, 0, 0], this.tip * 1.25);
        return null;
    }
}
