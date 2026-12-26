import type { Color } from "../boxes";
import { axisAngle } from "../vehicles/rig";
import { Parking } from "./parking";
import type { StructurePart } from "./structure";

const WALL: Color = [0.55, 0.12, 0.08];
const TRIM: Color = [0.92, 0.9, 0.84];
const ROOF: Color = [0.2, 0.21, 0.23];
const FLOOR: Color = [0.62, 0.6, 0.56];

/** An open-front machine shed with a row of four bays. */
export class VehicleBarn extends Parking {
    readonly kind = "vehicle-barn" as const;
    readonly label = "Vehicle barn";
    readonly bayCount = 4;
    readonly bayWidth = 7.5;
    readonly width = this.bayCount * this.bayWidth;
    readonly depth = 16;
    /** wall height at the eaves */
    readonly wallHeight = 5.5;
    readonly clearHeight = this.wallHeight - 0.7;
    readonly roofRise = 3;
    /** room for a combine to pull out and reverse back in */
    override readonly yard = 24;

    constructor() {
        super();
        this.empty();
    }

    parts(): StructurePart[] {
        const w = this.width;
        const d = this.depth;
        const h = this.wallHeight;
        const wall = 0.3;
        const parts: StructurePart[] = [
            // Concrete floor on a plinth that reaches into the ground.
            { offset: [0, -1, 0], size: [w + 1, 2, d + 1], color: FLOOR },
            // Back and side walls; the front is open.
            { offset: [0, h / 2, -d / 2 + wall / 2], size: [w, h, wall], color: WALL },
            { offset: [w / 2 - wall / 2, h / 2, 0], size: [wall, h, d], color: WALL },
            { offset: [-w / 2 + wall / 2, h / 2, 0], size: [wall, h, d], color: WALL },
            // Beam across the front, and posts between the bays.
            { offset: [0, h - 0.35, d / 2 - 0.25], size: [w, 0.7, 0.45], color: TRIM },
        ];
        for (let i = 0; i <= this.bayCount; i++)
            parts.push({
                offset: [-w / 2 + i * this.bayWidth, h / 2, d / 2 - 0.25],
                size: [0.45, h, 0.45],
                color: TRIM,
            });
        // Gables over the side walls, and the two roof slopes from the eaves (with overhang) to the ridge.
        for (const side of [-1, 1])
            parts.push({ offset: [side * (w / 2 - wall / 2), h, 0], size: [wall, this.roofRise, d], color: WALL, shape: "prism" });
        const run = d / 2 + 0.8;
        const slope = Math.hypot(run, this.roofRise);
        const pitch = Math.atan2(this.roofRise, run);
        for (const side of [-1, 1])
            parts.push({
                offset: [0, h + this.roofRise / 2 + 0.15, (side * run) / 2],
                size: [w + 1.2, 0.25, slope],
                color: ROOF,
                rotation: axisAngle([1, 0, 0], side * pitch),
            });
        return parts;
    }
}
