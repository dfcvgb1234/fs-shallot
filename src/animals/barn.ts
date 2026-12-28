import { type Good, GOODS } from "../goods";
import { Storehouse } from "../structures/storehouse";
import type { Animal } from "../vehicles/cargo";
import type { BarnUse } from "../vehicles/hold";
import { BREEDS_FROM, CARE, CARE_CHANGE, givingAt, HERDS, type HerdType } from "./herds";

/** Amounts too small to count: what is left of adding up. */
const TINY = 1e-6;

/**
 * A building where animals live. Feed and straw are brought to it and used up, what the animals give waits to be fetched,
 * and those picked out to be sold stand in its pen. What they need and give is in ./herds; what is brought to it, in ".".
 */
export abstract class AnimalBarn extends Storehouse {
    abstract readonly animal: Animal;
    /** how many live here. Those in the pen aren't among them: they need nothing any more */
    herd = 0;
    /** how far the next young one is, 0 to 1 */
    growing = 0;
    /** how well they are kept, 0 to 1 */
    care = 1;
    /** liters of manure that lie here */
    manure = 0;
    /** what is not brought to it by itself */
    readonly unsupplied = new Set<Good>();
    /** the part of an animal that isn't grown yet: `stock` has whole ones */
    private begun = 0;
    private rooms: Partial<Record<Good, number>> | null = null;

    get type(): HerdType {
        return HERDS[this.animal];
    }

    get capacity(): Partial<Record<Good, number>> {
        const { feeds, feedRoom, strawRoom, product, room, pen } = this.type;
        return (this.rooms ??= { ...Object.fromEntries(feeds.map((good) => [good, feedRoom])), straw: strawRoom, [product]: room, [this.animal]: pen });
    }

    /** It keeps what its animals need. */
    gives(good: Good): boolean {
        return good === this.type.product || good === this.animal;
    }

    broughtBy(good: Good): BarnUse | null {
        return good === "straw" ? "bedding" : this.type.feeds.includes(good) ? "feed" : null;
    }

    /** Animals that live here as well as those in the pen. */
    totalOf(good: Good): number {
        return this.stockOf(good) + (good === this.animal ? this.herd : 0);
    }

    /** Several kinds of feed share the room. */
    override spaceFor(good: Good): number {
        const { feeds, feedRoom } = this.type;
        return feeds.includes(good) ? Math.max(0, feedRoom - this.feed) : super.spaceFor(good);
    }

    /** How much feed of any kind there is. */
    get feed(): number {
        return this.type.feeds.reduce((sum, good) => sum + this.stockOf(good), 0);
    }

    /** Animals picked out to be sold, or grown and ready to go. */
    get penned(): number {
        return this.stockOf(this.animal);
    }

    get places(): number {
        return Math.max(0, this.type.places - this.herd);
    }

    /** Liters of manure there is room for. */
    get manureSpace(): number {
        return Math.max(0, this.type.manureRoom - this.manure);
    }

    /** What their care is heading for with what there is now. */
    get outlook(): number {
        if (!this.herd) return 1;
        return (this.feed > TINY ? CARE.fed : 0) + (this.stockOf("straw") > TINY ? CARE.bedded : 0) + (this.manureSpace > TINY ? CARE.clean : 0);
    }

    /** Whether there is no more room for what they give. */
    get full(): boolean {
        return this.spaceFor(this.type.product) <= TINY;
    }

    /**
     * Let the animals live for part of a month: a short one, since nothing changes in between (see `keepAnimals`). In the
     * sandbox they want for nothing and use nothing up.
     */
    live(months: number, sandbox = false): void {
        const { eats, straw, gives, product, manure, breeds } = this.type;
        if (sandbox) this.care = 1;
        if (!this.herd) {
            this.care = 1;
            return;
        }
        const fed = sandbox ? 1 : this.eat(this.herd * eats * months);
        const bedded = sandbox ? 1 : this.use("straw", this.herd * straw * months);
        const clean = this.manureSpace > TINY || sandbox;
        this.manure += Math.min(this.manureSpace, this.herd * manure * months * ((fed + bedded) / 2));
        const heading = fed * CARE.fed + bedded * CARE.bedded + (clean ? CARE.clean : 0);
        this.care += Math.min(CARE_CHANGE * months, Math.max(-CARE_CHANGE * months, heading - this.care));
        const made = Math.min(this.spaceFor(product), this.herd * gives * givingAt(this.care) * months);
        if (GOODS[product].unit === "head") {
            this.begun = this.full ? this.begun : this.begun + made;
            const grown = Math.floor(this.begun + TINY);
            this.begun -= this.putIn(product, grown);
        } else this.stock[product] = this.stockOf(product) + made;
        if (this.care < BREEDS_FROM || this.herd < 2 || !this.places) return;
        this.growing += this.herd * breeds * months;
        const born = Math.min(this.places, Math.floor(this.growing + TINY));
        this.herd += born;
        this.growing = this.places ? Math.max(0, this.growing - born) : 0;
    }

    /** Eat so much feed, of each kind by its share of what there is. Returns how much of it there was, 0 to 1. */
    private eat(amount: number): number {
        const there = this.feed;
        const eaten = Math.min(amount, there);
        if (eaten > 0) for (const good of this.type.feeds) this.stock[good] = Math.max(0, this.stockOf(good) * (1 - eaten / there));
        return amount > 0 ? eaten / amount : 1;
    }

    private use(good: Good, amount: number): number {
        return amount > 0 ? this.takeOut(good, amount) / amount : 1;
    }
}

/** Meters between a barn and a manure store, from middle to middle, that manure still goes by itself. */
export const MANURE_REACH = 80;
