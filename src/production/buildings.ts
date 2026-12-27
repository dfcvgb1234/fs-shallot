import type { Color } from "../boxes";
import { type Grain, isGrain } from "../fields/crop-types";
import type { Good } from "../goods";
import { gableRoof, type StructurePart } from "../structures/structure";
import { axisAngle } from "../vehicles/rig";
import { Production } from "./production";
import type { ProductionKind } from "./recipes";

const CONCRETE: Color = [0.5, 0.48, 0.44];
const SHEET: Color = [0.7, 0.72, 0.68];
const PLASTER: Color = [0.82, 0.77, 0.65];
const BRICK: Color = [0.44, 0.17, 0.11];
const TILE: Color = [0.36, 0.13, 0.08];
const SLATE: Color = [0.15, 0.16, 0.19];
const BLUE: Color = [0.2, 0.36, 0.5];
const TIMBER: Color = [0.33, 0.21, 0.12];
const TRIM: Color = [0.92, 0.9, 0.84];
const DOOR: Color = [0.16, 0.32, 0.24];
const PANE: Color = [0.24, 0.33, 0.4];
const STEEL: Color = [0.58, 0.61, 0.63];
const DARK_STEEL: Color = [0.33, 0.36, 0.39];

/** Meters from the middle to the front and back walls: a loading platform is left in front. */
const FRONT = 5;
const BACK = -5.8;

/** The floor, on a plinth that reaches into the ground. */
const slab = (width: number, depth: number): StructurePart => ({ offset: [0, -0.95, 0], size: [width, 2.1, depth], color: CONCRETE });

/** Moves parts along x and z. */
const at = (x: number, z: number, parts: StructurePart[]): StructurePart[] => parts.map((part) => ({ ...part, offset: [part.offset[0] + x, part.offset[1], part.offset[2] + z] }));

/** Walls from `left` to `right` and from the back to the front, under a gabled roof. */
function hall(left: number, right: number, height: number, rise: number, wall: Color, roof: Color): StructurePart[] {
    const [width, depth, x, z] = [right - left, FRONT - BACK, (left + right) / 2, (FRONT + BACK) / 2];
    return [{ offset: [x, height / 2, z], size: [width, height, depth], color: wall }, ...at(x, z, gableRoof({ width, depth, y: height, rise, wall, roof, eaves: 0.2 }))];
}

/** A wide door in the front wall, in its frame. */
const door = (x: number, width: number, height: number): StructurePart[] => [
    { offset: [x, height / 2, FRONT], size: [width + 0.4, height + 0.2, 0.12], color: TRIM },
    { offset: [x, height / 2, FRONT], size: [width, height, 0.2], color: DOOR },
];

/** Framed windows in the front wall. */
const windows = (y: number, ...xs: number[]): StructurePart[] =>
    xs.flatMap((x): StructurePart[] => [
        { offset: [x, y, FRONT], size: [1.5, 1.5, 0.1], color: TRIM },
        { offset: [x, y, FRONT], size: [1.25, 1.25, 0.16], color: PANE },
    ]);

const tank = (x: number, z: number, across: number, height: number, cap: "cone" | "dome"): StructurePart[] => [
    { offset: [x, height / 2, z], size: [across, height, across], color: STEEL, shape: "cylinder" },
    { offset: [x, height, z], size: [across + 0.1, across / 4, across + 0.1], color: cap === "cone" ? DARK_STEEL : STEEL, shape: cap },
];

/** Cleans grain and dresses it as seed: of one crop at a time, which the player sets. */
export class SeedPlant extends Production {
    readonly kind = "seed-plant" as const;
    readonly label = "Seed plant";
    readonly width = 16;
    readonly depth = 12;
    override readonly asset = "models/seed-plant.glb";
    /** the grain that is brought to it. What it still has of another it works up as well */
    takes: Grain = "wheat";

    override get inputs(): readonly Good[] {
        return [this.takes];
    }

    override spaceFor(good: Good): number {
        return isGrain(good) && good !== this.takes ? 0 : super.spaceFor(good);
    }

    parts(): StructurePart[] {
        return [
            slab(this.width, this.depth),
            ...hall(-7.8, 7.8, 5, 3, SHEET, SLATE),
            // The tower with the sieves, and the bins behind the roof.
            { offset: [-4.9, 5.2, 0], size: [4.4, 10.4, 10.3], color: [0.17, 0.25, 0.2] },
            { offset: [-4.9, 10.5, 0], size: [4.8, 0.3, 10.6], color: SLATE },
            ...[1.5, 4.8].map((x): StructurePart => ({ offset: [x, 8.5, -2.6], size: [2.8, 5, 2.8], color: STEEL, shape: "cylinder" })),
            ...door(0, 4.2, 3.7),
            ...windows(2.4, 4.4, 6.5),
        ];
    }
}

/** A tall brick mill between its grain bins and a low flour store. */
export class GrainMill extends Production {
    readonly kind = "grain-mill" as const;
    readonly label = "Grain mill";
    readonly width = 14;
    readonly depth = 12;
    override readonly asset = "models/grain-mill.glb";

    parts(): StructurePart[] {
        return [
            slab(this.width, this.depth),
            ...hall(-3.8, 3.6, 9.5, 3.6, BRICK, TILE),
            ...hall(3.6, 6.8, 4.4, 1.2, PLASTER, SLATE),
            ...[-3.6, 0, 3.4].flatMap((z) => tank(-5.4, z - 0.6, 3, 9.6, "cone")),
            // The hoist over the loading doors.
            { offset: [0, 10.8, 5.4], size: [1.6, 2.2, 0.9], color: TIMBER },
            ...door(0, 3.6, 3.6),
            ...windows(5.6, -2.4, 2.2),
            ...windows(8.2, -2.4, 2.2),
        ];
    }
}

/** A white dairy with a blue roof, its milk tanks beside it. */
export class Dairy extends Production {
    readonly kind = "dairy" as const;
    readonly label = "Dairy";
    readonly width = 16;
    readonly depth = 12;
    override readonly asset = "models/dairy.glb";

    parts(): StructurePart[] {
        return [
            slab(this.width, this.depth),
            ...hall(-7.8, 4.3, 4, 2.4, PLASTER, BLUE),
            { offset: [-1.75, 0.35, (FRONT + BACK) / 2], size: [12.2, 0.7, FRONT - BACK + 0.1], color: BLUE },
            ...[-3.6, 0, 3].flatMap((z) => tank(6.2, z, 2.7, 7.6, "dome")),
            ...door(0, 4, 3.5),
            ...windows(2.5, -6, -3.8, 3.2),
        ];
    }
}

/** A brick spinning mill under a sawtooth roof, with a chimney. */
export class Spinnery extends Production {
    readonly kind = "spinnery" as const;
    readonly label = "Spinnery";
    readonly width = 16;
    readonly depth = 12;
    override readonly asset = "models/spinnery.glb";

    parts(): StructurePart[] {
        const span = 15.4 / 3;
        const parts: StructurePart[] = [
            slab(this.width, this.depth),
            { offset: [0, 2.3, (FRONT + BACK) / 2], size: [15.4, 4.6, FRONT - BACK], color: BRICK },
            { offset: [6.8, 6.4, 2], size: [1, 12.8, 1], color: BRICK },
            { offset: [6.8, 12.8, 2], size: [1.3, 0.3, 1.3], color: DARK_STEEL },
            ...door(0, 4, 3.5),
            ...windows(2.4, -6, -3.8, 3.8, 5.6),
        ];
        for (const i of [-1, 0, 1])
            parts.push(
                { offset: [i * span, 4.6, (FRONT + BACK) / 2], size: [FRONT - BACK, 2.2, span], color: SLATE, shape: "prism", rotation: axisAngle([0, 1, 0], Math.PI / 2) },
                { offset: [i * span - span / 4, 5.6, FRONT], size: [1.5, 0.8, 0.12], color: PANE },
            );
        return parts;
    }
}

/** A butcher's with pens at its side, where the animals are brought in. */
export class Butcher extends Production {
    readonly kind = "butcher" as const;
    readonly label = "Butcher";
    readonly width = 14;
    readonly depth = 12;
    override readonly asset = "models/butcher.glb";

    parts(): StructurePart[] {
        const parts: StructurePart[] = [
            slab(this.width, this.depth),
            ...hall(-6.8, 6.8, 4, 2.6, PLASTER, TILE),
            { offset: [0, 0.4, (FRONT + BACK) / 2], size: [13.7, 0.8, FRONT - BACK + 0.1], color: BRICK },
            { offset: [5, 7, -4], size: [1.2, 2, 1.2], color: BRICK },
            ...door(0, 3.6, 3.2),
            ...windows(2.3, 3.6, 5.6),
        ];
        // The pen.
        for (let x = -6.4; x < -3; x += 0.8) parts.push({ offset: [x, 0.65, 5.9], size: [0.08, 1.3, 0.08], color: STEEL });
        for (const y of [0.5, 0.85, 1.2]) parts.push({ offset: [-4.9, y, 5.9], size: [3.2, 0.06, 0.06], color: STEEL });
        return parts;
    }
}

/** Every production the build menu offers. */
export const PRODUCTIONS = [SeedPlant, GrainMill, Dairy, Spinnery, Butcher] as const;
export const PRODUCTION_KINDS: readonly ProductionKind[] = PRODUCTIONS.map((Type) => new Type().kind);
