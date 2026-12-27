import type { Color } from "../boxes";
import { CROPS } from "../fields/crop-types";
import { type Good, seedOf } from "../goods";
import { axisAngle } from "../vehicles/rig";
import { Storehouse } from "./storehouse";
import type { StructurePart } from "./structure";

/** The stores of what goes on the fields. Tools fill up at them (../fields/supplies), and their cards sell what they keep (../economy/supplies). */

const CONCRETE: Color = [0.5, 0.48, 0.44];
const STEEL: Color = [0.58, 0.61, 0.63];
const DARK_STEEL: Color = [0.33, 0.36, 0.39];
const GREEN: Color = [0.2, 0.42, 0.24];
const CREAM: Color = [0.86, 0.83, 0.74];
const TANK: Color = [0.9, 0.9, 0.86];
const BLUE: Color = [0.16, 0.33, 0.55];

/** A store the player buys supplies for, on its card. */
export abstract class SupplyStore extends Storehouse {
    abstract override readonly kind: "seed-silo" | "fertilizer-silo" | "liquid-tank";
    /** what is bought by itself when little is left */
    readonly auto = new Set<Good>();
}

/** Four posts at the corners of a square, and a band around them near the top. */
const stand = (out: number, h: number): StructurePart[] => [
    ...[-out, out].flatMap((x) => [-out, out].map((z): StructurePart => ({ offset: [x, h / 2, z], size: [0.22, h, 0.22], color: DARK_STEEL }))),
    ...[-out, out].flatMap((at): StructurePart[] => [
        { offset: [at, h - 0.3, 0], size: [0.14, 0.18, out * 2], color: DARK_STEEL },
        { offset: [0, h - 0.3, at], size: [out * 2, 0.18, 0.14], color: DARK_STEEL },
    ]),
];

/** L of seed a silo holds, of all crops together: enough for 50 ha. */
export const SEED_ROOM = 10_000;

/** Seed of every crop, kept apart in bins that share the room there is. */
export class SeedSilo extends SupplyStore {
    readonly kind = "seed-silo" as const;
    readonly label = "Seed silo";
    readonly width = 6;
    readonly depth = 6;
    override readonly asset = "models/seed-silo.glb";
    readonly capacity: Partial<Record<Good, number>> = Object.fromEntries(CROPS.map((crop) => [seedOf(crop), SEED_ROOM]));

    /** L of seed in it, of all crops */
    get total(): number {
        return this.goods.reduce((sum, good) => sum + this.stockOf(good), 0);
    }

    override spaceFor(good: Good): number {
        return this.capacityOf(good) > 0 ? Math.max(0, SEED_ROOM - this.total) : 0;
    }

    parts(): StructurePart[] {
        const parts: StructurePart[] = [{ offset: [0, -0.9, 0], size: [6, 2, 6], color: CONCRETE }, ...stand(2.4, 3.4)];
        for (const x of [-1.3, 1.3])
            for (const z of [-1.3, 1.3])
                parts.push(
                    { offset: [x, 4.4, z], size: [2.3, 3.4, 2.3], color: STEEL, shape: "cylinder" },
                    { offset: [x, 6.1, z], size: [2.5, 1.1, 2.5], color: GREEN, shape: "cone" },
                    { offset: [x, 2.3, z], size: [1.1, 1, 1.1], color: DARK_STEEL, shape: "cylinder" },
                );
        // The spout that fills the drills.
        parts.push({ offset: [0, 2.4, 2.4], size: [0.3, 1.6, 0.3], color: DARK_STEEL, shape: "cylinder", rotation: axisAngle([1, 0, 0], -0.5) });
        return parts;
    }
}

/** Fertilizer granules, in a tall hopper on legs. */
export class FertilizerSilo extends SupplyStore {
    readonly kind = "fertilizer-silo" as const;
    readonly label = "Fertilizer silo";
    readonly width = 5;
    readonly depth = 5;
    override readonly asset = "models/fertilizer-silo.glb";
    /** L; enough for 50 ha */
    readonly capacity: Partial<Record<Good, number>> = { "solid-fertilizer": 20_000 };

    parts(): StructurePart[] {
        return [
            { offset: [0, -0.9, 0], size: [5, 2, 5], color: CONCRETE },
            ...stand(1.7, 4),
            { offset: [0, 6.4, 0], size: [3.6, 5, 3.6], color: CREAM, shape: "cylinder" },
            { offset: [0, 8.9, 0], size: [3.7, 1.1, 3.7], color: CREAM, shape: "cone" },
            { offset: [0, 3.5, 0], size: [1.8, 1.2, 1.8], color: STEEL, shape: "cylinder" },
            { offset: [0, 2.6, 0], size: [0.6, 1, 0.6], color: DARK_STEEL, shape: "cylinder" },
        ];
    }
}

/** What a liquid tank can be set to. */
export type Liquid = "liquid-fertilizer" | "herbicide";
export const LIQUIDS: readonly Liquid[] = ["liquid-fertilizer", "herbicide"];

/** One liquid for the sprayers, as it is set to. */
export class LiquidTank extends SupplyStore {
    readonly kind = "liquid-tank" as const;
    readonly label = "Liquid tank";
    readonly width = 5;
    readonly depth = 5;
    override readonly asset = "models/liquid-tank.glb";
    /** L; enough to fertilize 60 ha, or to spray 75 ha against weeds */
    readonly room = 15_000;
    /** what it is for; `setLiquid` changes it */
    liquid: Liquid = "liquid-fertilizer";

    get capacity(): Partial<Record<Good, number>> {
        return { [this.liquid]: this.room };
    }

    parts(): StructurePart[] {
        return [
            { offset: [0, -0.9, 0], size: [5, 2, 5], color: CONCRETE },
            { offset: [0, 2.2, 0], size: [3.9, 4.2, 3.9], color: TANK, shape: "cylinder" },
            { offset: [0, 4.3, 0], size: [3.9, 0.7, 3.9], color: TANK, shape: "dome" },
            { offset: [0, 1.2, 0], size: [4, 0.14, 4], color: DARK_STEEL, shape: "cylinder" },
            { offset: [0, 3.2, 0], size: [4, 0.14, 4], color: DARK_STEEL, shape: "cylinder" },
            // The pump the sprayers are filled by.
            { offset: [0, 0.6, 2.15], size: [0.9, 1, 0.5], color: BLUE },
            { offset: [1.4, 2.3, 1.7], size: [0.16, 4.4, 0.16], color: DARK_STEEL, shape: "cylinder" },
        ];
    }
}

export const SUPPLY_STORES = [SeedSilo, FertilizerSilo, LiquidTank] as const;
