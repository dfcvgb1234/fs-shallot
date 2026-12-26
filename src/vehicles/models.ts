import type { Vec3 } from "./rig";
import { Drill, Harvester, Support, Tractor, Trailer, Truck } from "./categories";

/**
 * Concrete vehicle models. A new vehicle is a class here that extends its category and overrides only
 * the values that differ from the category's standard ones; add it to VEHICLE_MODELS to list it.
 */

/**
 * The low-poly combine model (`public/models/combine.glb`): body, four wheels, an unloading auger, and a
 * header with its cross auger and reel. Its sizes are the model's at `modelScale`.
 */
export class CombineHarvester extends Harvester {
    readonly model = "Combine harvester";
    override readonly asset = "models/combine.glb";
    override readonly modelScale = 1.5;
    /** the header is 3.36 model units wide */
    override readonly harvestWidth = 5;
    override readonly spout: Vec3 = [6.17, 3.09, 0.375];
    override readonly width = 3.7;
    override readonly length = 11.4;
    override readonly height = 4.5;
    override readonly color: [number, number, number] = [0.9, 0.62, 0.1];
}

/** A smaller, older combine: narrower header, smaller tank. */
export class CompactCombine extends Harvester {
    readonly model = "Compact combine";
    override readonly harvestWidth = 4.5;
    override readonly grainTankCapacity = 5500;
    override readonly workingSpeed = 6.4;
    override readonly length = 7;
    override readonly color: [number, number, number] = [0.2, 0.45, 0.2];
}

/**
 * A 1970s-style row-crop tractor (`public/models/tractor.glb`, in meters): body and four wheels. Its `Hitch`
 * node is the drawbar pin that a trailer's `Hitch` node goes on.
 */
export class UtilityTractor extends Tractor {
    readonly model = "Utility tractor";
    override readonly asset = "models/tractor.glb";
    override readonly width = 2.4;
    override readonly length = 4.65;
    override readonly height = 2.7;
}

/**
 * A bonneted six-wheel grain truck (`public/models/truck.glb`, in meters). Its `Bed` node is hinged at the
 * rear of the chassis and its `Tailgate` at the top of the bed, for tipping.
 */
export class GrainTruck extends Truck {
    readonly model = "Grain truck";
    override readonly asset = "models/truck.glb";
    override readonly width = 2.65;
    override readonly length = 8.6;
    override readonly height = 3.1;
}

/**
 * A tandem-axle tipping trailer (`public/models/trailer.glb`, in meters). Its `Hitch` node is the drawbar eye,
 * and `Bed` and `Tailgate` hinge as the truck's do.
 */
export class GrainTrailer extends Trailer {
    readonly model = "Grain trailer";
    override readonly asset = "models/trailer.glb";
    override readonly width = 2.64;
    override readonly length = 5.2;
    override readonly height = 2.32;
}

/** A 6 m seed drill on its own wheels. */
export class SeedDrill extends Drill {
    readonly model = "Seed drill";
}

/** Brings diesel to machines working in the field. */
export class FuelBowser extends Support {
    readonly model = "Fuel bowser";
    override readonly color: [number, number, number] = [0.9, 0.62, 0.1];
}

/** Every vehicle model, for menus and lookups. */
export const VEHICLE_MODELS = [CombineHarvester, CompactCombine, UtilityTractor, GrainTruck, GrainTrailer, SeedDrill, FuelBowser] as const;

/** What a vehicle barn sells for its bays: one model per category. Trailers are bought for a parked tractor. */
export const SHOP = [CombineHarvester, UtilityTractor, SeedDrill, GrainTruck, FuelBowser] as const;
