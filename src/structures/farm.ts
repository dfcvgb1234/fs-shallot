import type { Color } from "../boxes";
import { axisAngle } from "../vehicles/rig";
import { type Grain, GRAINS } from "../fields/crop-types";
import type { Good } from "../goods";
import { BALE_GOODS, BALE_KINDS, BALE_SIZES, type BaleGood, type BaleKind, type Deck, deckCapacity, isBaleGood } from "../bales/stack";
import { Dock, GrainDock } from "./dock";
import type { Store } from "./store";
import { Housing, type SeasonalStep } from "./housing";
import { gableRoof, Structure, type StructurePart } from "./structure";

const BRICK: Color = [0.44, 0.17, 0.11];
const PLASTER: Color = [0.82, 0.77, 0.65];
const TILE: Color = [0.36, 0.13, 0.08];
const SLATE: Color = [0.15, 0.16, 0.19];
const TIMBER: Color = [0.33, 0.21, 0.12];
const TRIM: Color = [0.92, 0.9, 0.84];
const DOOR: Color = [0.16, 0.32, 0.24];
const PANE: Color = [0.24, 0.33, 0.4];
const CONCRETE: Color = [0.5, 0.48, 0.44];
const STEEL: Color = [0.58, 0.61, 0.63];
const DARK_STEEL: Color = [0.33, 0.36, 0.39];
const SHADE: Color = [0.1, 0.08, 0.07];

/** A floor slab `border` wider than the walls, on a plinth that reaches into the ground. */
const slab = (width: number, depth: number, border = 0.3): StructurePart => ({
    offset: [0, -1, 0],
    size: [width + border, 2, depth + border],
    color: CONCRETE,
});

/** A framed window on a wall that faces z (front or back) or x (a side). */
function window(x: number, y: number, z: number, faces: "x" | "z", w = 1.1, h = 1.25): StructurePart[] {
    const box = (along: number, up: number, out: number): [number, number, number] =>
        faces === "z" ? [along, up, out] : [out, up, along];
    return [
        { offset: [x, y, z], size: box(w + 0.24, h + 0.24, 0.1), color: TRIM },
        { offset: [x, y, z], size: box(w, h, 0.16), color: PANE },
        { offset: [x, y, z], size: box(0.07, h, 0.2), color: TRIM },
    ];
}

/** Two-storey farmhouse with a porch and two chimneys. Workers of either kind live in it. */
export class Farmhouse extends Housing {
    readonly kind = "farmhouse" as const;
    readonly label = "Farmhouse";
    readonly beds = 4;
    readonly width = 14;
    readonly depth = 9;

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 5.2;
        const front = d / 2;
        const parts: StructurePart[] = [
            slab(w, d),
            { offset: [0, h / 2, 0], size: [w, h, d], color: PLASTER },
            { offset: [0, 0.35, 0], size: [w + 0.12, 0.7, d + 0.12], color: BRICK },
            ...gableRoof({ width: w, depth: d, y: h, rise: 3.6, wall: PLASTER, roof: TILE, eaves: 0.5 }),
            // Door, step and porch roof.
            { offset: [0, 1.15, front], size: [1.45, 2.3, 0.14], color: TRIM },
            { offset: [0, 1.1, front], size: [1.15, 2.15, 0.2], color: DOOR },
            { offset: [0, -0.35, front + 0.8], size: [2.6, 0.9, 1.6], color: CONCRETE },
            { offset: [0, 2.75, front + 0.8], size: [3, 0.14, 1.9], color: TILE, rotation: axisAngle([1, 0, 0], 0.2) },
        ];
        for (const x of [-1.25, 1.25]) parts.push({ offset: [x, 1.35, front + 1.45], size: [0.14, 2.6, 0.14], color: TRIM });
        for (const x of [-4.6, -2.3, 2.3, 4.6])
            for (const y of [1.65, 4.05]) for (const z of [front, -front]) parts.push(...window(x, y, z, "z"));
        parts.push(...window(0, 4.05, front, "z"));
        for (const side of [-1, 1]) {
            for (const z of [-2, 2]) for (const y of [1.65, 4.05]) parts.push(...window((side * w) / 2, y, z, "x"));
            parts.push(
                { offset: [side * (w / 2 - 1.2), h + 3.4, 0], size: [0.8, 2.2, 0.8], color: BRICK },
                { offset: [side * (w / 2 - 1.2), h + 4.5, 0], size: [1, 0.16, 1], color: CONCRETE },
            );
        }
        return parts;
    }
}

/** Low timber cabin for seasonal workers, with a door and a window for each. It hires them by itself when there is work. */
export class WorkersCabin extends Housing {
    readonly kind = "workers-cabin" as const;
    readonly label = "Workers' cabin";
    readonly width = 9;
    readonly depth = 5;
    readonly beds = 2;
    override readonly seasonalOnly = true;
    override readonly wanted: Record<SeasonalStep, number> = { cultivating: 0, sowing: 0, treating: 0, harvesting: 0 };

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 2.6;
        const front = d / 2;
        const parts: StructurePart[] = [
            slab(w, d),
            { offset: [0, h / 2, 0], size: [w, h, d], color: TIMBER },
            ...gableRoof({ width: w, depth: d, y: h, rise: 1.5, wall: TIMBER, roof: TILE, eaves: 0.4 }, 0.2),
            // The step in front of both doors, and the stove's chimney.
            { offset: [0, -0.35, front + 0.6], size: [w * 0.6, 0.9, 1.2], color: CONCRETE },
            { offset: [0, h + 1.5, 0], size: [0.5, 1.4, 0.5], color: BRICK },
        ];
        for (const side of [-1, 1])
            parts.push(
                { offset: [side * 1.3, 1.08, front], size: [1.2, 2.16, 0.12], color: TRIM },
                { offset: [side * 1.3, 1.05, front], size: [1, 2.02, 0.18], color: DOOR },
                ...window(side * 3.2, 1.45, front, "z", 1, 0.95),
                ...window(side * 2.3, 1.45, -front, "z", 1, 0.95),
            );
        for (const x of [-w / 2, w / 2])
            for (const z of [-front, front]) parts.push({ offset: [x, h / 2, z], size: [0.18, h, 0.18], color: TRIM });
        return parts;
    }
}

/** Long brick-and-timber barn for animals, with big doors at the front and a ridge vent. */
export class LivestockBarn extends Structure {
    readonly kind = "livestock-barn" as const;
    readonly label = "Livestock barn";
    readonly width = 28;
    readonly depth = 13;

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 4;
        const rise = 3.4;
        const front = d / 2;
        const parts: StructurePart[] = [
            slab(w, d, 0.8),
            { offset: [0, 0.75, 0], size: [w + 0.1, 1.5, d + 0.1], color: BRICK },
            { offset: [0, h / 2 + 0.7, 0], size: [w, h - 1.4, d], color: TIMBER },
            ...gableRoof({ width: w, depth: d, y: h, rise, wall: TIMBER, roof: SLATE }),
            { offset: [0, h + rise + 0.35, 0], size: [w * 0.8, 0.5, 1], color: DARK_STEEL },
        ];
        // Sliding doors in the middle, on their rail.
        parts.push({ offset: [0, 1.75, front], size: [4.4, 3.5, 0.2], color: SHADE });
        for (const side of [-1, 1])
            parts.push(
                { offset: [side * 2.3, 1.75, front + 0.16], size: [2.3, 3.5, 0.12], color: [0.5, 0.14, 0.1] },
                { offset: [side * 2.3, 1.75, front + 0.23], size: [2.6, 0.14, 0.06], color: TRIM, rotation: axisAngle([0, 0, 1], side * 0.95) },
            );
        parts.push({ offset: [0, 3.62, front + 0.18], size: [9.6, 0.14, 0.16], color: DARK_STEEL });
        // A row of low stable windows.
        for (let i = 0; i < 4; i++)
            for (const side of [-1, 1]) {
                const x = side * (5.4 + i * 2.35);
                parts.push(...window(x, 2.35, front, "z", 1.3, 0.8), ...window(x, 2.35, -front, "z", 1.3, 0.8));
            }
        for (const side of [-1, 1]) parts.push(...window((side * w) / 2, h + 1.1, 0, "x", 1.2, 1.1));
        return parts;
    }
}

/** Small timber shed. */
export class Shed extends Structure {
    readonly kind = "shed" as const;
    readonly label = "Shed";
    readonly width = 5;
    readonly depth = 4;

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 2.4;
        const parts: StructurePart[] = [
            slab(w, d),
            { offset: [0, h / 2, 0], size: [w, h, d], color: TIMBER },
            ...gableRoof({ width: w, depth: d, y: h, rise: 1.3, wall: TIMBER, roof: SLATE, eaves: 0.35 }, 0.2),
            { offset: [-0.9, 1.05, d / 2], size: [1.5, 2.1, 0.12], color: TRIM },
            { offset: [-0.9, 1.03, d / 2], size: [1.3, 1.96, 0.18], color: DOOR },
            ...window(1.3, 1.45, d / 2, "z", 0.9, 0.8),
        ];
        // Corner boards.
        for (const x of [-w / 2, w / 2])
            for (const z of [-d / 2, d / 2]) parts.push({ offset: [x, h / 2, z], size: [0.18, h, 0.18], color: TRIM });
        return parts;
    }
}

/** Glass house on a low wall, with rows of plants inside. */
export class Greenhouse extends Structure {
    readonly kind = "greenhouse" as const;
    readonly label = "Greenhouse";
    readonly width = 16;
    readonly depth = 7;

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 2.6;
        const rise = 1.7;
        const glass = { color: [0.72, 0.86, 0.88] as Color, opacity: 0.28 };
        const parts: StructurePart[] = [slab(w, d)];
        // Low wall and glass sides.
        for (const side of [-1, 1]) {
            parts.push(
                { offset: [0, 0.3, (side * d) / 2], size: [w, 0.6, 0.18], color: BRICK },
                { offset: [(side * w) / 2, 0.3, 0], size: [0.18, 0.6, d], color: BRICK },
                { offset: [0, (h + 0.6) / 2, (side * d) / 2], size: [w, h - 0.6, 0.05], ...glass },
                { offset: [(side * w) / 2, (h + 0.6) / 2, 0], size: [0.05, h - 0.6, d], ...glass },
                { offset: [(side * w) / 2, h, 0], size: [0.05, rise, d], shape: "prism", ...glass },
                { offset: [0, h, (side * d) / 2], size: [w + 0.1, 0.12, 0.12], color: TRIM },
            );
        }
        const pitch = Math.atan2(rise, d / 2);
        const slope = Math.hypot(rise, d / 2);
        for (const side of [-1, 1])
            parts.push({
                offset: [0, h + rise / 2, (side * d) / 4],
                size: [w, 0.05, slope],
                rotation: axisAngle([1, 0, 0], side * pitch),
                ...glass,
            });
        parts.push({ offset: [0, h + rise, 0], size: [w + 0.1, 0.14, 0.14], color: TRIM });
        // Frames every 2 m.
        for (let i = 0; i <= 8; i++) {
            const x = -w / 2 + i * 2;
            for (const side of [-1, 1])
                parts.push(
                    { offset: [x, h / 2, (side * d) / 2], size: [0.09, h, 0.12], color: TRIM },
                    {
                        offset: [x, h + rise / 2, (side * d) / 4],
                        size: [0.09, 0.1, slope],
                        color: TRIM,
                        rotation: axisAngle([1, 0, 0], side * pitch),
                    },
                );
        }
        // Benches of seedlings.
        for (const z of [-2.1, 0, 2.1])
            parts.push(
                { offset: [0, 0.4, z], size: [w - 2, 0.12, 1.1], color: TIMBER },
                { offset: [0, 0.6, z], size: [w - 2.4, 0.35, 0.8], color: [0.25, 0.47, 0.17] },
            );
        return parts;
    }
}

/** Liters left that count as none. */
export const DREGS = 1;

/**
 * Corrugated steel grain silo with a cone roof, a ladder and a filling pipe. Grain is tipped onto the grate in
 * front of it, and drains into the store; a spout over the same place loads vehicles from it.
 */
export class Silo extends GrainDock implements Store {
    readonly goods: readonly Good[] = GRAINS;
    readonly kind = "silo" as const;
    readonly label = "Grain silo";
    readonly width = 7;
    readonly depth = 7;
    /** liters it holds */
    readonly capacity = 300_000;
    /** liters per second its spout loads a vehicle at */
    readonly loadRate = 350;

    /** liters in store, and of which crop: it keeps to one until it is empty */
    grain = 0;
    crop: Grain = "wheat";

    get room(): number {
        return Math.max(0, this.capacity - this.grain - this.heap);
    }

    /** The crop it holds, or null while it is empty. */
    get holds(): Grain | null {
        return this.grain > DREGS ? this.crop : this.heap > 0 ? this.heapCrop : null;
    }

    accepts(crop: Grain): boolean {
        return this.holds === null || this.holds === crop;
    }

    protected take(liters: number, crop: Grain): void {
        this.grain += liters;
        this.crop = crop;
    }

    stockOf(good: Good): number {
        return this.crop === good ? this.grain : 0;
    }

    capacityOf(good: Good): number {
        return this.accepts(good as Grain) ? this.capacity : 0;
    }

    spaceFor(good: Good): number {
        return this.accepts(good as Grain) ? this.room : 0;
    }

    putIn(good: Good, amount: number): number {
        const fits = Math.min(amount, this.spaceFor(good));
        if (fits > 0) this.take(fits, good as Grain);
        return fits;
    }

    takeOut(good: Good, amount: number): number {
        const there = Math.min(amount, this.stockOf(good));
        this.grain -= there;
        return there;
    }

    /** The mouth of the spout, in the silo's frame: over the bed of a vehicle backed up to the grate. */
    readonly spout: [number, number, number] = [0, 5.6, 6.9];

    parts(): StructurePart[] {
        const h = 11;
        const across = 6.4;
        const parts: StructurePart[] = [
            { offset: [0, -0.9, 0], size: [7, 2, 7], color: CONCRETE, shape: "cylinder" },
            { offset: [0, h / 2, 0], size: [across, h, across], color: STEEL, shape: "cylinder" },
            { offset: [0, h, 0], size: [across + 0.5, 2, across + 0.5], color: DARK_STEEL, shape: "cone" },
            { offset: [0, h + 1.9, 0], size: [0.9, 0.5, 0.9], color: STEEL, shape: "cylinder" },
            ...this.grate(),
            // Hatch at the foot.
            { offset: [0, 1.1, across / 2], size: [1, 1.7, 0.16], color: DARK_STEEL },
        ];
        // Hoops.
        for (let y = 1; y < h; y += 1.25)
            parts.push({ offset: [0, y, 0], size: [across + 0.1, 0.12, across + 0.1], color: DARK_STEEL, shape: "cylinder" });
        // Ladder, on the side.
        for (const z of [-0.25, 0.25]) parts.push({ offset: [across / 2 + 0.2, h / 2, z], size: [0.07, h, 0.07], color: DARK_STEEL });
        for (let y = 0.4; y < h; y += 0.45) parts.push({ offset: [across / 2 + 0.2, y, 0], size: [0.05, 0.05, 0.5], color: DARK_STEEL });
        // The pipe that fills it from the top.
        // The spout that loads vehicles, from high on the wall down to over their beds.
        const [, mouth, reach] = this.spout;
        const top = 9.4;
        const fall = Math.atan2(reach - across / 2, top - mouth);
        parts.push(
            {
                offset: [0, (top + mouth) / 2 + 0.2, (reach + across / 2) / 2],
                size: [0.42, Math.hypot(reach - across / 2, top - mouth), 0.42],
                color: STEEL,
                shape: "cylinder",
                rotation: axisAngle([1, 0, 0], -fall),
            },
            { offset: [0, mouth, reach], size: [0.6, 0.7, 0.6], color: DARK_STEEL, shape: "cylinder" },
        );
        parts.push({ offset: [-across / 2 - 0.2, h / 2 + 0.4, 0], size: [0.24, h + 0.8, 0.24], color: STEEL, shape: "cylinder" });
        return parts;
    }
}

/** One of a shelter's bays, between its posts: bales of one size are stacked in it. */
export interface BaleBay {
    readonly deck: Deck;
    /** x of its middle */
    readonly x: number;
    kind: BaleKind;
    good: BaleGood;
    count: number;
}

/** kg of straw or hay that goes in one bay, at most. */
const BAY_CAPACITY = 20_000;

/** Open-sided shelter that bales are stacked in: each of its bays takes one size, of straw or of hay. */
export class HayShelter extends Dock implements Store {
    readonly goods: readonly Good[] = BALE_GOODS;
    readonly kind = "hay-shelter" as const;
    readonly label = "Hay shelter";
    readonly width = 15;
    readonly depth = 9;

    readonly bays: readonly BaleBay[] = [0, -1, 1].map((i) => ({
        deck: { width: 4.3, length: 7.4, height: 4.3, floor: 0.03, middle: 0 },
        x: i * 4.9,
        kind: "medium" as const,
        good: "straw" as const,
        count: 0,
    }));

    protected get stopZ(): number {
        return this.depth / 2 + 0.6;
    }

    get spot(): string {
        return "the hay shelter";
    }

    /** How many bales of a size are in it. */
    holds(kind: BaleKind, good: BaleGood = "straw"): number {
        return this.bays.reduce((sum, bay) => sum + (bay.kind === kind && bay.good === good ? bay.count : 0), 0);
    }

    /** kg of straw in it. */
    get straw(): number {
        return this.stockOf("straw");
    }

    /** kg of hay in it. */
    get hay(): number {
        return this.stockOf("hay");
    }

    /** kg it could hold of a size, were it all for that. */
    capacity(kind: BaleKind): number {
        return this.bays.reduce((sum, { deck }) => sum + deckCapacity(deck, kind, BAY_CAPACITY) * BALE_SIZES[kind].mass, 0);
    }

    /** How many more bales of a size go in: beside others of that size and good, or in an empty bay. */
    roomFor(kind: BaleKind, good: BaleGood = "straw"): number {
        return this.bays.reduce((sum, bay) => sum + (bay.count === 0 || (bay.kind === kind && bay.good === good) ? deckCapacity(bay.deck, kind, BAY_CAPACITY) - bay.count : 0), 0);
    }

    /** Stack a bale in it. Returns whether there was room. */
    put(kind: BaleKind, good: BaleGood = "straw"): boolean {
        const fits = (bay: BaleBay) => bay.count < deckCapacity(bay.deck, kind, BAY_CAPACITY);
        const bay = this.bays.find((b) => b.count > 0 && b.kind === kind && b.good === good && fits(b)) ?? this.bays.find((b) => b.count === 0);
        if (!bay) return false;
        bay.kind = kind;
        bay.good = good;
        bay.count++;
        return true;
    }

    /** Take a bale out of it: from the bay with the fewest of that size, so one is soon free. Returns whether there was one. */
    take(kind: BaleKind, good: BaleGood = "straw"): boolean {
        const [bay] = this.bays.filter((b) => b.count > 0 && b.kind === kind && b.good === good).sort((a, b) => a.count - b.count);
        if (!bay) return false;
        bay.count--;
        return true;
    }

    stockOf(good: Good): number {
        return isBaleGood(good) ? BALE_KINDS.reduce((sum, kind) => sum + this.holds(kind, good) * BALE_SIZES[kind].mass, 0) : 0;
    }

    capacityOf(good: Good): number {
        return isBaleGood(good) ? this.capacity("medium") : 0;
    }

    spaceFor(good: Good): number {
        return isBaleGood(good) ? this.roomFor("medium", good) * BALE_SIZES.medium.mass : 0;
    }

    /** As many medium bales as that makes. */
    putIn(good: Good, amount: number): number {
        const { mass } = BALE_SIZES.medium;
        let kg = 0;
        while (isBaleGood(good) && kg + mass <= amount && this.put("medium", good)) kg += mass;
        return kg;
    }

    /** Whole bales, the smallest first, until that much is out. */
    takeOut(good: Good, amount: number): number {
        let kg = 0;
        if (isBaleGood(good)) for (const kind of BALE_KINDS) while (kg < amount && this.take(kind, good)) kg += BALE_SIZES[kind].mass;
        return kg;
    }

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 5;
        const parts: StructurePart[] = [
            slab(w, d, 0.6),
            ...gableRoof({ width: w, depth: d, y: h, rise: 2, wall: TIMBER, roof: [0.17, 0.25, 0.2] }, 0.2),
        ];
        for (let i = 0; i <= 3; i++)
            for (const side of [-1, 1])
                parts.push({ offset: [-w / 2 + 0.15 + (i * (w - 0.3)) / 3, h / 2, side * (d / 2 - 0.15)], size: [0.3, h, 0.3], color: TIMBER });
        for (const side of [-1, 1]) parts.push({ offset: [0, h - 0.15, side * (d / 2 - 0.15)], size: [w, 0.3, 0.2], color: TIMBER });
        // The bales in it are drawn with all the others (see ../bales/view).
        return parts;
    }
}

/** Round concrete slurry tank under a domed cover. */
export class SlurryTank extends Structure {
    readonly kind = "slurry-tank" as const;
    readonly label = "Slurry tank";
    readonly width = 14;
    readonly depth = 14;

    parts(): StructurePart[] {
        const h = 3.4;
        const across = 13.2;
        const parts: StructurePart[] = [
            { offset: [0, h / 2 - 1, 0], size: [across, h + 2, across], color: CONCRETE, shape: "cylinder" },
            { offset: [0, h, 0], size: [across - 0.1, 2.6, across - 0.1], color: [0.17, 0.25, 0.2], shape: "dome" },
            { offset: [0, h, 0], size: [across + 0.25, 0.3, across + 0.25], color: DARK_STEEL, shape: "cylinder" },
            { offset: [0, h + 2.65, 0], size: [0.7, 0.5, 0.7], color: DARK_STEEL, shape: "cylinder" },
            // Pump and outlet pipe at the front.
            { offset: [0, 0.6, across / 2 + 0.2], size: [1, 1.2, 0.8], color: [0.75, 0.52, 0.12] },
            { offset: [0.75, h / 2, across / 2 + 0.15], size: [0.22, h + 0.6, 0.22], color: DARK_STEEL, shape: "cylinder" },
        ];
        for (let i = 0; i < 24; i++) {
            const a = (i / 24) * Math.PI * 2;
            parts.push({
                offset: [(Math.sin(a) * across) / 2, h / 2 - 0.1, (Math.cos(a) * across) / 2],
                size: [0.3, h, 0.14],
                color: [0.54, 0.52, 0.48],
                rotation: axisAngle([0, 1, 0], a),
            });
        }
        return parts;
    }
}

/** Buildings and storage. Workers live in the farmhouse and the cabin, the silo stores grain and the hay shelter bales; the rest make a farm. */
export const FARM_BUILDINGS = [Farmhouse, WorkersCabin, LivestockBarn, Shed, Greenhouse, Silo, HayShelter, SlurryTank] as const;
