import type { Color } from "../boxes";
import type { Good } from "../goods";
import { gableRoof, type StructureKind, type StructurePart } from "../structures/structure";
import { Storehouse } from "../structures/storehouse";
import { axisAngle, type Vec3 } from "../vehicles/rig";
import type { RigNode } from "../vehicles/vehicle";
import { AnimalBarn } from "./barn";

const CONCRETE: Color = [0.5, 0.48, 0.44];
const BRICK: Color = [0.44, 0.17, 0.11];
const TILE: Color = [0.36, 0.13, 0.08];
const SLATE: Color = [0.15, 0.16, 0.19];
const TIMBER: Color = [0.33, 0.21, 0.12];
const TRIM: Color = [0.92, 0.9, 0.84];
const STEEL: Color = [0.58, 0.61, 0.63];
const DARK_STEEL: Color = [0.33, 0.36, 0.39];
const SHADE: Color = [0.1, 0.08, 0.07];
const MANURE: Color = [0.27, 0.19, 0.11];

/** The floor, on a plinth that reaches into the ground. */
const slab = (width: number, depth: number): StructurePart => ({ offset: [0, -1, 0], size: [width, 2, depth], color: CONCRETE });

/** A rail fence along x. */
const fence = (from: number, to: number, z: number): StructurePart[] => [0.5, 0.95].map((y): StructurePart => ({ offset: [(from + to) / 2, y, z], size: [to - from, 0.1, 0.1], color: STEEL }));

/** Long brick-and-timber barn, with big doors at the front and a ridge vent. */
export class CattleBarn extends AnimalBarn {
    readonly kind = "livestock-barn" as const;
    readonly label = "Cattle barn";
    override readonly asset = "models/cattle-barn.glb";
    readonly width = 28;
    readonly depth = 13;
    readonly animal = "cattle" as const;

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 4;
        const rise = 3.4;
        const front = d / 2;
        const parts: StructurePart[] = [
            slab(w, d),
            { offset: [0, 0.75, 0], size: [w - 0.3, 1.5, d - 0.3], color: BRICK },
            { offset: [0, h / 2 + 0.7, 0], size: [w - 0.4, h - 1.4, d - 0.4], color: TIMBER },
            ...gableRoof({ width: w, depth: d, y: h, rise, wall: TIMBER, roof: SLATE }),
            { offset: [0, h + rise + 0.35, 0], size: [w * 0.8, 0.5, 1], color: DARK_STEEL },
            { offset: [0, 1.75, front - 0.15], size: [4.4, 3.5, 0.2], color: SHADE },
        ];
        // Sliding doors in the middle, on their rail.
        for (const side of [-1, 1])
            parts.push(
                { offset: [side * 2.3, 1.75, front], size: [2.3, 3.5, 0.12], color: [0.5, 0.14, 0.1] },
                { offset: [side * 2.3, 1.75, front + 0.07], size: [2.6, 0.14, 0.06], color: TRIM, rotation: axisAngle([0, 0, 1], side * 0.95) },
            );
        return parts;
    }
}

/** A low timber barn, open at the front behind a fence. */
export class SheepBarn extends AnimalBarn {
    readonly kind = "sheep-barn" as const;
    readonly label = "Sheep barn";
    override readonly asset = "models/sheep-barn.glb";
    readonly width = 18;
    readonly depth = 10;
    readonly animal = "sheep" as const;

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const h = 3;
        const parts: StructurePart[] = [
            slab(w, d),
            { offset: [0, h / 2, -d / 2 + 0.15], size: [w - 0.4, h, 0.2], color: TIMBER },
            ...[-1, 1].map((side): StructurePart => ({ offset: [side * (w / 2 - 0.15), h / 2, -1.6], size: [0.2, h, 6.5], color: TIMBER })),
            ...gableRoof({ width: w, depth: d, y: h, rise: 2.2, wall: TIMBER, roof: SLATE, eaves: 0.3 }),
            ...fence(-w / 2 + 0.3, w / 2 - 0.3, 4.5),
        ];
        for (let i = 0; i <= 3; i++) parts.push({ offset: [-w / 2 + 0.3 + (i * (w - 0.6)) / 3, h / 2, 4.6], size: [0.25, h, 0.25], color: TIMBER });
        return parts;
    }
}

/** A low brick sty with a row of pens in front of it. */
export class Pigsty extends AnimalBarn {
    readonly kind = "pigsty" as const;
    readonly label = "Pigsty";
    override readonly asset = "models/pigsty.glb";
    readonly width = 20;
    readonly depth = 11;
    readonly animal = "pigs" as const;

    parts(): StructurePart[] {
        const { width: w } = this;
        const h = 2.8;
        const [back, front] = [-5.2, 1.3];
        const roof = gableRoof({ width: w - 0.4, depth: front - back, y: h, rise: 2, wall: BRICK, roof: TILE, eaves: 0.2 });
        const parts: StructurePart[] = [
            slab(w, this.depth),
            { offset: [0, h / 2, (back + front) / 2], size: [w - 0.6, h, front - back], color: BRICK },
            ...roof.map((part): StructurePart => ({ ...part, offset: [part.offset[0], part.offset[1], part.offset[2] + (back + front) / 2] })),
            { offset: [0, 0.5, 5], size: [w - 0.8, 1, 0.2], color: BRICK },
        ];
        for (const x of [-9.5, -5.75, -2, 2, 5.75, 9.5]) parts.push({ offset: [x, 0.5, 3.2], size: [0.2, 1, 3.6], color: BRICK });
        return parts;
    }
}

/** How much higher or lower a heap has to be before it is drawn again, as a share. */
const NOTICED = 0.01;

/** A floor between three walls that manure from the barns near it is heaped on, for a manure spreader to fetch. */
export class ManureStore extends Storehouse {
    readonly kind = "manure-store" as const;
    readonly label = "Manure store";
    override readonly asset = "models/manure-store.glb";
    readonly width = 10;
    readonly depth = 8;
    readonly capacity: Partial<Record<Good, number>> = { manure: 80_000 };
    /** how full it is drawn */
    private shown = 0;

    get fill(): number {
        return this.stockOf("manure") / this.capacityOf("manure");
    }

    /** Whether its heap has changed enough since it was last drawn to be drawn anew: call `sync` then. */
    get stale(): boolean {
        return Math.abs(this.fill - this.shown) >= NOTICED || (this.fill <= 0) !== (this.shown <= 0);
    }

    override sync(...args: Parameters<Storehouse["sync"]>): void {
        this.shown = this.fill;
        super.sync(...args);
    }

    protected override nodeScale(node: RigNode): Vec3 | null {
        return node.name === "Heap" ? [1, Math.max(0.001, 2 * this.fill), 1] : null;
    }

    parts(): StructurePart[] {
        const { width: w, depth: d } = this;
        const high = Math.max(0.02, 2 * this.fill);
        return [
            slab(w, d),
            { offset: [0, 0.9, -d / 2 + 0.15], size: [w, 1.8, 0.3], color: CONCRETE },
            ...[-1, 1].map((side): StructurePart => ({ offset: [side * (w / 2 - 0.15), 0.9, 0], size: [0.3, 1.8, d], color: CONCRETE })),
            { offset: [0, high / 2, -0.4], size: [w - 0.8, high, d - 1.4], color: MANURE },
        ];
    }
}

/** What the build menu offers for animals. */
export const BARNS = [CattleBarn, SheepBarn, Pigsty] as const;
export const ANIMAL_BUILDINGS = [...BARNS, ManureStore] as const;
export const ANIMAL_KINDS: readonly StructureKind[] = ANIMAL_BUILDINGS.map((Type) => new Type().kind);
