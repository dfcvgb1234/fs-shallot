import type { World } from "@dylanebert/shallot";
import type { Color } from "../boxes";
import { type Field } from "../fields";
import { bounds, type Point2, pointInPolygon } from "../fields/geometry";
import type { Good } from "../goods";
import { type Heightmap, Terrain } from "../terrain";
import { axisAngle, type Quat } from "../vehicles/rig";
import type { RigNode } from "../vehicles/vehicle";
import { Dock } from "./dock";
import { Storehouse } from "./storehouse";
import { Structure, type StructurePart } from "./structure";

/** Where a water tanker fills up, and the sprinkler that waters by itself (see ../fields/irrigation and ../fields/sprinkling). */

const CONCRETE: Color = [0.5, 0.48, 0.44];
const STEEL: Color = [0.58, 0.61, 0.63];
const DARK_STEEL: Color = [0.33, 0.36, 0.39];
const WATER_BLUE: Color = [0.2, 0.45, 0.66];
const RED: Color = [0.7, 0.13, 0.11];

/** Keeps water from the mains, which refills it slowly for a price. Nothing hauls it elsewhere. */
export class WaterTank extends Storehouse {
    readonly kind = "water-tank" as const;
    readonly label = "Water tank";
    override readonly asset = "models/water-tank.glb";
    readonly width = 6;
    readonly depth = 6;
    readonly capacity: Partial<Record<Good, number>> = { water: 60_000 };
    /** whether it stopped filling for want of money */
    unpaid = false;

    /** What is in it is for water tankers alone. */
    gives(): boolean {
        return false;
    }

    parts(): StructurePart[] {
        return [
            { offset: [0, -0.9, 0], size: [6, 2, 6], color: CONCRETE },
            { offset: [0, 2.3, 0], size: [5.4, 4.4, 5.4], color: STEEL, shape: "cylinder" },
            { offset: [0, 4.5, 0], size: [5.6, 0.9, 5.6], color: DARK_STEEL, shape: "cone" },
            { offset: [0, 0.7, 2.75], size: [0.5, 1.2, 0.5], color: WATER_BLUE },
        ];
    }
}

/** Meters from the water within which a pump has to stand. */
export const PUMP_REACH = 20;

/** Meters from a point to the nearest water. */
function waterDistance({ waterDistance: distances, settings: { size } }: Heightmap, x: number, z: number): number {
    const n = Math.round(Math.sqrt(distances.length));
    const cell = (v: number) => Math.max(0, Math.min(n - 1, Math.round((v / size + 0.5) * (n - 1))));
    return distances[cell(z) * n + cell(x)]!;
}

/** Takes water out of a lake or river, as much as is wanted and for nothing. */
export class WaterPump extends Dock {
    readonly kind = "water-pump" as const;
    readonly label = "Water pump";
    override readonly asset = "models/water-pump.glb";
    readonly width = 3;
    readonly depth = 3;

    protected get stopZ(): number {
        return this.depth / 2 + 0.6;
    }

    get spot(): string {
        return "the water pump";
    }

    override siteProblem(world: World): string | null {
        const { map } = world.resource(Terrain);
        return map && waterDistance(map, ...this.position) > PUMP_REACH ? `Too far from water: put it within ${PUMP_REACH} m of a lake or river` : null;
    }

    parts(): StructurePart[] {
        return [
            { offset: [0, -0.9, 0], size: [3, 2, 3], color: CONCRETE },
            { offset: [0, 0.65, -0.2], size: [1.1, 1.1, 1.6], color: WATER_BLUE },
            { offset: [0, 2.1, 0.9], size: [0.22, 4, 0.22], color: DARK_STEEL, shape: "cylinder" },
        ];
    }
}

/** Throws water in a circle around it, for as long as it is switched on and a field there is dry. */
export class Sprinkler extends Structure {
    readonly kind = "sprinkler" as const;
    readonly label = "Sprinkler";
    override readonly asset = "models/sprinkler.glb";
    readonly width = 2;
    readonly depth = 2;
    /** meters it throws */
    readonly reach = 60;

    /** switched on by the player */
    on = true;
    /** whether it is throwing water now, and why it isn't though it should, or "" */
    running = false;
    problem = "";
    /** radians its gun is turned */
    turned = 0;
    /** ids of the fields it is seeing through to the end */
    readonly watering = new Set<number>();
    private shares = new WeakMap<Point2[], { at: Point2; share: number }>();

    /** Share of a field that its water reaches, 0 to 1. */
    shareOf({ points }: Pick<Field, "points">): number {
        const { position: at, reach } = this;
        const known = this.shares.get(points);
        if (known && known.at[0] === at[0] && known.at[1] === at[1]) return known.share;
        const [x0, z0, x1, z1] = bounds(points);
        const step = Math.max(1, Math.max(x1 - x0, z1 - z0) / 60);
        let [inside, reached] = [0, 0];
        for (let x = x0 + step / 2; x < x1; x += step)
            for (let z = z0 + step / 2; z < z1; z += step) {
                if (!pointInPolygon(x, z, points)) continue;
                inside++;
                if (Math.hypot(x - at[0], z - at[1]) <= reach) reached++;
            }
        const share = inside ? reached / inside : 0;
        this.shares.set(points, { at: [...at], share });
        return share;
    }

    override get look(): number {
        return this.turned;
    }

    override nodeMotion(node: RigNode): Quat | null {
        return node.name === "Gun" ? axisAngle([0, 1, 0], this.turned) : null;
    }

    parts(): StructurePart[] {
        return [
            { offset: [0, -0.4, 0], size: [1.7, 1, 1.7], color: CONCRETE },
            { offset: [0, 0.7, 0], size: [0.18, 1.2, 0.18], color: WATER_BLUE, shape: "cylinder" },
            { offset: [0, 1.7, 0.4], size: [0.14, 0.14, 1.6], color: RED, rotation: axisAngle([1, 0, 0], -0.4) },
        ];
    }
}

/** What waters fields, or gives the water for it. */
export const WATER_BUILDINGS = [WaterTank, WaterPump, Sprinkler] as const;
