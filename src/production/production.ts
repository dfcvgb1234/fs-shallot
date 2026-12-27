import { type Good, GOODS } from "../goods";
import { Storehouse } from "../structures/storehouse";
import { type Making, type ProductionKind, type Recipe, RECIPES } from "./recipes";

/** Amounts too small to work with: what is left of adding up. */
const TINY = 1e-6;

/**
 * A building that makes one good of another: goods are brought to it, worked up at a steady rate, and wait there for
 * what they were made into to be fetched. What it makes of what is in ./recipes; when it works, and what is brought to it, in ".".
 */
export abstract class Production extends Storehouse {
    abstract override readonly kind: ProductionKind;
    /** switched on by the player */
    on = true;
    /** what is not brought to it without being asked for */
    readonly unsupplied = new Set<Good>();
    /** how much of a good the player asked to have brought, that hasn't come yet */
    readonly asked: Partial<Record<Good, number>> = {};
    /** the part of an animal still to be worked up, once it is out of the pen: `stock` has whole ones */
    private readonly begun: Partial<Record<Good, number>> = {};

    get recipe(): Recipe {
        return RECIPES[this.kind];
    }

    get capacity(): Partial<Record<Good, number>> {
        return this.recipe.room;
    }

    /** What it takes in now. */
    get inputs(): readonly Good[] {
        return this.recipe.makes.map(({ good }) => good);
    }

    /** It keeps what it works up. */
    gives(good: Good): boolean {
        return !this.recipe.makes.some((making) => making.good === good);
    }

    override putIn(good: Good, amount: number): number {
        const fits = super.putIn(good, amount);
        const asked = this.asked[good];
        if (asked === undefined) return fits;
        if (asked - fits > TINY) this.asked[good] = asked - fits;
        else delete this.asked[good];
        return fits;
    }

    /** How much of an input is there to work up, one that is begun included. */
    left(good: Good): number {
        return this.stockOf(good) + (this.begun[good] ?? 0);
    }

    /** What there is to work up now, whether or not what it is made into has room. */
    get waiting(): Making[] {
        return this.recipe.makes.filter(({ good }) => this.left(good) > TINY);
    }

    /** What it can make now. */
    get makeable(): Making[] {
        return this.waiting.filter(({ out }) => this.spaceFor(out) > TINY);
    }

    /**
     * Work for up to so many months, until there is nothing left to work up or no room for what comes of it. Several
     * inputs are worked up side by side, each by its share of what there is, so they run out together and it makes no
     * difference in how many steps the time passes. Returns the months it worked.
     */
    work(months: number): number {
        const { rate } = this.recipe;
        let left = months;
        while (left > 0) {
            const making = this.makeable;
            if (!making.length) break;
            const total = making.reduce((sum, { good }) => sum + this.left(good), 0);
            const speeds = making.map(({ good }) => (rate * this.left(good)) / total);
            const made: Partial<Record<Good, number>> = {};
            for (const [i, { out, yields }] of making.entries()) made[out] = (made[out] ?? 0) + speeds[i]! * yields;
            // Until something runs out or fills up, everything goes on evenly.
            const time = Math.min(left, total / rate, ...Object.entries(made).map(([out, speed]) => this.spaceFor(out as Good) / speed));
            for (const [i, { good, out, yields }] of making.entries()) {
                const used = Math.min(this.left(good), speeds[i]! * time);
                this.use(good, used);
                this.stock[out] = this.stockOf(out) + used * yields;
            }
            left -= time;
        }
        return months - Math.max(0, left);
    }

    private use(good: Good, amount: number): void {
        const left = this.left(good) - amount;
        this.stock[good] = GOODS[good].unit === "head" ? Math.floor(left + TINY) : left;
        this.begun[good] = left - this.stock[good];
    }
}
