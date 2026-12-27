import type { Good } from "../goods";

/** What a vehicle carries goods in: one good at a time. */
export interface Cargo {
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

    constructor(good: Good, capacityOf: (good: Good) => number) {
        this.good = good;
        this.capacityOf = capacityOf;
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
