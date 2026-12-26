import { axisAngle, type Quat, type Vec3 } from "./rig";
import type { RigNode } from "./vehicle";
import { Drill, Harvester, Header, Support, Tractor, Trailer, Truck } from "./categories";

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
 * A walker combine of the middle class (`public/models/combine-medium.glb`, in meters). Its headers come off: the
 * `Feeder` node is hinged under the cab and takes one at its front end.
 */
export class MediumCombine extends Harvester {
    readonly model = "Medium combine";
    override readonly asset = "models/combine-medium.glb";
    override readonly maxHeaderWidth = 10.5;
    override readonly grainTankCapacity = 15000;
    override readonly unloadRate = 180;
    override readonly spout: Vec3 = [7, 2.92, 1.3];
    override readonly fuelCapacity = 1150;
    override readonly fuelPerKm = 9;
    override readonly width = 3.62;
    override readonly length = 9.6;
    override readonly height = 3.75;
    override readonly color: [number, number, number] = [0.66, 0.75, 0.12];
}

/** A combine of the largest class on front tracks (`public/models/combine-large.glb`, in meters). Its headers come off too. */
export class LargeCombine extends Harvester {
    readonly model = "Large combine";
    override readonly asset = "models/combine-large.glb";
    override readonly sprocketRadius = 0.56;
    override readonly maxHeaderWidth = 13;
    override readonly grainTankCapacity = 20000;
    override readonly unloadRate = 210;
    override readonly spout: Vec3 = [8.5, 3.16, 1.45];
    override readonly fuelCapacity = 1300;
    override readonly fuelPerKm = 12;
    override readonly width = 3.6;
    override readonly length = 11.6;
    override readonly height = 3.88;
    override readonly color: [number, number, number] = [0.7, 0.09, 0.11];
}

/** A header with a cross auger (`public/models/header-medium.glb`, in meters) for either of the larger combines. */
export class GrainHeader extends Header {
    readonly model = "Grain header";
    override readonly asset = "models/header-medium.glb";
    override readonly cuttingWidth = 9.3;
    override readonly width = 9.5;
    override readonly color: [number, number, number] = [0.66, 0.75, 0.12];
}

/** A header that carries the crop to the middle on belts (`public/models/header-large.glb`, in meters), for the largest combine. */
export class DraperHeader extends Header {
    readonly model = "Draper header";
    override readonly asset = "models/header-large.glb";
    override readonly cuttingWidth = 12.2;
    override readonly width = 12.4;
    override readonly mass = 4200;
    override readonly color: [number, number, number] = [0.7, 0.09, 0.11];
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

/** A modern four-wheel-drive tractor of the middle class (`public/models/tractor-medium.glb`, in meters). */
export class RowCropTractor extends Tractor {
    readonly model = "Row-crop tractor";
    override readonly asset = "models/tractor-medium.glb";
    override readonly power = 270;
    override readonly towCapacity = 24000;
    override readonly maxImplementWidth = 9;
    override readonly hitch: Vec3 = [0, 0.49, -2.6];
    override readonly topSpeed = 15;
    override readonly workingSpeed = 6.5;
    override readonly fuelCapacity = 450;
    override readonly fuelPerKm = 4;
    override readonly width = 2.7;
    override readonly length = 5.7;
    override readonly height = 3.09;
    override readonly color: [number, number, number] = [0.11, 0.29, 0.61];
}

/**
 * A tractor of the largest class on four tracks (`public/models/tractor-large.glb`, in meters). It steers by bending in
 * the middle: `Frame_Front` turns about the joint, and the frame behind it carries the drawbar.
 */
export class TrackedTractor extends Tractor {
    readonly model = "Tracked tractor";
    override readonly asset = "models/tractor-large.glb";
    override readonly sprocketRadius = 0.56;
    override readonly power = 715;
    override readonly towCapacity = 48000;
    override readonly maxImplementWidth = 18;
    override readonly hitch: Vec3 = [0, 0.49, -3.7];
    override readonly topSpeed = 11;
    override readonly workingSpeed = 7;
    override readonly acceleration = 1.6;
    override readonly fuelCapacity = 1960;
    override readonly fuelPerKm = 9;
    override readonly width = 3;
    override readonly length = 7.6;
    override readonly height = 3.8;
    override readonly color: [number, number, number] = [0.7, 0.09, 0.11];

    protected override nodeMotion(node: RigNode): Quat | null {
        return node.name === "Frame_Front" ? axisAngle([0, 1, 0], this.steer) : super.nodeMotion(node);
    }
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
export const VEHICLE_MODELS = [
    CombineHarvester,
    CompactCombine,
    MediumCombine,
    LargeCombine,
    UtilityTractor,
    RowCropTractor,
    TrackedTractor,
    GrainTruck,
    GrainTrailer,
    SeedDrill,
    GrainHeader,
    DraperHeader,
    FuelBowser,
] as const;

/** What the shop sells, category by category, each from small to large. */
export const SHOP = [
    CombineHarvester,
    MediumCombine,
    LargeCombine,
    GrainHeader,
    DraperHeader,
    UtilityTractor,
    RowCropTractor,
    TrackedTractor,
    GrainTruck,
    GrainTrailer,
    SeedDrill,
    FuelBowser,
] as const;
