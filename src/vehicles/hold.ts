import type { Good } from "../goods";

/** What a wagon that serves barns brings the animals (see `Cargo.use`). */
export type BarnUse = "feed" | "bedding";

/** What a vehicle carries goods in: one good at a time. */
export interface Cargo {
    /** set for one that only feeds animals or beds them down: it goes to stores that ask for it so (`Store.broughtBy`), which no other cargo does */
    readonly use?: BarnUse;
    /** what is in it, or was last, and how much */
    readonly good: Good;
    readonly amount: number;
    /** how much of a good it holds, 0 for one it isn't made for */
    capacityOf(good: Good): number;
    /** how much more of a good goes in: none beside another */
    roomFor(good: Good): number;
    /** Put some in. Returns how much went in. */
    put(good: Good, amount: number): number;
    /** Take some out. Returns how much there was. */
    take(amount: number): number;
}

/** Cargo that only has to be counted: `capacityOf` says how much of what goes in. */
export class Hold implements Cargo {
    good: Good;
    amount = 0;
    readonly capacityOf: (good: Good) => number;
    readonly use?: BarnUse;

    constructor(good: Good, capacityOf: (good: Good) => number, use?: BarnUse) {
        this.good = good;
        this.capacityOf = capacityOf;
        this.use = use;
    }

    roomFor(good: Good): number {
        return this.amount > 0 && this.good !== good ? 0 : Math.max(0, this.capacityOf(good) - this.amount);
    }

    put(good: Good, amount: number): number {
        const fits = Math.min(amount, this.roomFor(good));
        if (fits <= 0) return 0;
        this.good = good;
        this.amount += fits;
        return fits;
    }

    take(amount: number): number {
        const there = Math.max(0, Math.min(amount, this.amount));
        this.amount -= there;
        return there;
    }
}

/** Seconds after something went on or off that it is still taken to be going on: bales and animals go one by one. */
const LULL = 4;

/** Tells from how much a hold has in it whether it is being filled or emptied, for what moves on a machine meanwhile. */
export class Flow {
    private last: number | null = null;
    private left = 0;
    private direction = 0;

    /** Look again after some seconds. Returns 1 while it fills, -1 while it empties, and 0 at rest. */
    watch(amount: number, seconds: number): number {
        const change = this.last === null ? 0 : amount - this.last;
        this.last = amount;
        this.left = change ? LULL : Math.max(0, this.left - seconds);
        if (change) this.direction = Math.sign(change);
        return this.left > 0 ? this.direction : 0;
    }
}
