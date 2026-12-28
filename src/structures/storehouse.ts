import type { Good } from "../goods";
import { Dock } from "./dock";
import type { Store } from "./store";

/** A store that vehicles back up to, with room of its own for each good. Give it `capacity`, and `parts` as any building. */
export abstract class Storehouse extends Dock implements Store {
    /** how much of each good it keeps, at most */
    abstract readonly capacity: Partial<Record<Good, number>>;
    /** how much of each is in it */
    readonly stock: Partial<Record<Good, number>> = {};

    get goods(): readonly Good[] {
        if (this.listed?.of !== this.capacity) this.listed = { of: this.capacity, goods: Object.keys(this.capacity) as Good[] };
        return this.listed.goods;
    }
    /** its goods, listed once: every search for work asks every store */
    private listed: { of: Partial<Record<Good, number>>; goods: Good[] } | null = null;

    protected get stopZ(): number {
        return this.depth / 2 + 0.6;
    }

    get spot(): string {
        return `the ${this.label.toLowerCase()}`;
    }

    stockOf(good: Good): number {
        return this.stock[good] ?? 0;
    }

    capacityOf(good: Good): number {
        return this.capacity[good] ?? 0;
    }

    /** For goods that share the room there is, override this. */
    spaceFor(good: Good): number {
        return Math.max(0, this.capacityOf(good) - this.stockOf(good));
    }

    putIn(good: Good, amount: number): number {
        const fits = Math.max(0, Math.min(amount, this.spaceFor(good)));
        this.stock[good] = this.stockOf(good) + fits;
        return fits;
    }

    takeOut(good: Good, amount: number): number {
        const there = Math.max(0, Math.min(amount, this.stockOf(good)));
        this.stock[good] = this.stockOf(good) - there;
        return there;
    }
}
