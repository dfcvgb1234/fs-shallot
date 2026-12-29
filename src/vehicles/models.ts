import { axisAngle, compose, IDENTITY, type Pose, type Quat, type Vec3 } from "./rig";
import type { BedSpace } from "./bed";
import type { RigNode, VehiclePart } from "./vehicle";
import type { BaleGood, BaleKind, Deck } from "../bales/stack";
import type { Point2 } from "../fields/geometry";
import {
    LargeFeedMixer, LargeLivestockHauler, LargeManureSpreader, LargeMilkTanker, LargeStrawBlower, LivestockHauler, MediumFeedMixer, MediumStrawBlower, MilkTanker, SmallFeedMixer, SmallLivestockHauler,
    SmallManureSpreader, SmallMilkTanker, SmallStrawBlower, TrailedManureSpreader,
} from "./livestock";
import { ARM_RANGE, armMotion, frontBucket, loaderParts, moveArms, WheelLoader } from "./loaders";
import { BoxSemiTrailer, LargeSemiTruck, LongGrainSemiTrailer, MilkSemiTrailer, ShortGrainSemiTrailer, SmallSemiTruck } from "./semis";
import { Baler, BaleTrailer, Cultivator, DiscHarrow, Drill, Harvester, Header, HeaderWagon, Mower, Plough, SeedbedCultivator, SelfPropelledSprayer, Sprayer, Spreader, Tractor, Trailer, Truck, WaterTanker } from "./categories";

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
    override readonly pin: Vec3 = [0, 0.55, -5.4];
    override readonly color: [number, number, number] = [0.7, 0.09, 0.11];
}

/** The wagon of a grain header (`public/models/header-wagon-short.glb`, in meters, with a `Hitch` node at the drawbar eye). */
export class ShortHeaderWagon extends HeaderWagon {
    readonly model = "Header wagon 9 m";
    override readonly asset = "models/header-wagon-short.glb";
    override readonly length = 10;
    readonly drawbar: Vec3 = [0, 0.55, 6.2];
    readonly axle = -2.2;
}

/** The wagon of a draper header (`public/models/header-wagon-long.glb`). */
export class LongHeaderWagon extends HeaderWagon {
    readonly model = "Header wagon 12 m";
    override readonly asset = "models/header-wagon-long.glb";
    override readonly length = 12.9;
    readonly drawbar: Vec3 = [0, 0.55, 7.65];
    readonly axle = -2.9;
}

/** A header with its wagon. */
function wagonFor<W extends HeaderWagon>(header: Header, wagon: W): W {
    wagon.header = header;
    return wagon;
}

/** A header with a cross auger (`public/models/header-medium.glb`, in meters) for either of the larger combines. */
export class GrainHeader extends Header {
    readonly model = "Grain header";
    override readonly asset = "models/header-medium.glb";
    override readonly cuttingWidth = 9.3;
    override readonly width = 9.5;
    override readonly color: [number, number, number] = [0.66, 0.75, 0.12];
    readonly wagon: HeaderWagon = wagonFor(this, new ShortHeaderWagon());
}

/** A header that carries the crop to the middle on belts (`public/models/header-large.glb`, in meters), for the largest combine. */
export class DraperHeader extends Header {
    readonly model = "Draper header";
    override readonly asset = "models/header-large.glb";
    override readonly cuttingWidth = 12.2;
    override readonly width = 12.4;
    override readonly mass = 4200;
    override readonly color: [number, number, number] = [0.7, 0.09, 0.11];
    readonly wagon: HeaderWagon = wagonFor(this, new LongHeaderWagon());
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
    readonly model: string = "Row-crop tractor";
    override readonly asset: string = "models/tractor-medium.glb";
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

/** The same one with a front loader on it (`public/models/tractor-medium-loader.glb`), to load grain off a floor. It does all that the other does. */
export class LoaderRowCropTractor extends RowCropTractor {
    override readonly model = "Row-crop tractor with loader";
    override readonly optionOf = "Row-crop tractor";
    override readonly asset = "models/tractor-medium-loader.glb";

    readonly bucket = frontBucket();
    armUp = 0;
    tipped = 0;
    readonly digsAt = 4.5;
    readonly emptiesAt = 4.1;

    protected override tick(step: number): void {
        super.tick(step);
        moveArms(this, step);
    }

    override nodeMotion(node: RigNode): Quat | null {
        return armMotion(this, node, ARM_RANGE.tractor) ?? super.nodeMotion(node);
    }

    override parts(): VehiclePart[] {
        return [...super.parts(), ...loaderParts(this.digsAt, 2.4, 2.6)];
    }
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

    override nodeMotion(node: RigNode): Quat | null {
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

/** A light trailer on one axle. */
export class SmallGrainTrailer extends Trailer {
    readonly model = "Grain trailer 6 t";
    override readonly asset = "models/trailer-small.glb";
    override readonly width = 2.3;
    override readonly length = 4.2;
    override readonly height = 2.34;
    override readonly drawbar: Vec3 = [0, 0.49, 3.1];
    override readonly axle = -0.55;
    override readonly mass = 2000;
    override readonly cargoCapacity = 6000;
    override readonly space: BedSpace = { bottom: 1.86, top: 2.1, height: 1.05, from: 0.05, to: 3.85, floor: 0.07 };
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

/** A long trailer on three axles. */
export class LargeGrainTrailer extends Trailer {
    readonly model = "Grain trailer 18 t";
    override readonly asset = "models/trailer-large.glb";
    override readonly width = 2.68;
    override readonly length = 8.1;
    override readonly height = 2.69;
    override readonly drawbar: Vec3 = [0, 0.49, 5.4];
    override readonly axle = -0.75;
    override readonly mass = 5800;
    override readonly cargoCapacity = 18_000;
    override readonly space: BedSpace = { bottom: 2.22, top: 2.44, height: 1.3, from: 0.05, to: 7.75, floor: 0.07 };
}

// Seed drills in three sizes (`public/models/`, in meters, with a `Hitch` node at the drawbar).

/** A box drill on the tractor's arms, with disc coulters. */
export class SmallSeedDrill extends Drill {
    readonly model = "Seed drill 4 m";
    override readonly asset = "models/drill-small.glb";
    override readonly width = 4.26;
    override readonly length = 2.56;
    override readonly height = 2.12;
    override readonly drawbar: Vec3 = [0, 0.49, 1.25];
    override readonly mounted = true;
    override readonly mass = 1150;
    override readonly sowingWidth = 4;
    override readonly coulters = -0.57;
}

/** A tine drill that opens strips in the stubble and sows into them. */
export class MediumSeedDrill extends Drill {
    readonly model = "Seed drill 8 m";
    override readonly asset = "models/drill-medium.glb";
    override readonly width = 4.08;
    override readonly length = 5.14;
    override readonly height = 3.78;
    override readonly color: [number, number, number] = [0.85, 0.65, 0.07];
    override readonly drawbar: Vec3 = [0, 0.49, 4.4];
    override readonly axle = 0.95;
    override readonly mass = 11200;
    override readonly sowingWidth = 8;
    override readonly tank = 1800;
    override readonly coulters = -1;
    override readonly folds = true;
    override readonly clearance = 0.18;
}

/** Two rows of disc coulters behind a large hopper. Its wings fold twice. */
export class LargeSeedDrill extends Drill {
    readonly model = "Seed drill 15 m";
    override readonly asset = "models/drill-large.glb";
    override readonly width = 3.86;
    override readonly length = 8.44;
    override readonly height = 4.08;
    override readonly color: [number, number, number] = [0.18, 0.49, 0.26];
    override readonly drawbar: Vec3 = [0, 0.49, 5.3];
    override readonly axle = -1;
    override readonly mass = 10500;
    override readonly sowingWidth = 15;
    override readonly tank = 4000;
    override readonly coulters = -3.17;
    override readonly folds = true;
    override readonly clearance = 0.18;
}

// Machines that work the soil, in three sizes each (`public/models/`, in meters, with a `Hitch` node at the drawbar).

/** A mounted reversible plough. */
export class FourFurrowPlough extends Plough {
    readonly model = "Four-furrow plough";
    override readonly asset = "models/plough-small.glb";
    override readonly width = 2.72;
    override readonly length = 5.48;
    override readonly height = 1.84;
    override readonly drawbar: Vec3 = [0, 0.49, 2.35];
    override readonly mounted = true;
    override readonly mass = 1200;
    readonly workingWidth = 1.8;
    readonly tools = 4;
}

/** A longer mounted reversible plough. */
export class SixFurrowPlough extends Plough {
    readonly model = "Six-furrow plough";
    override readonly asset = "models/plough-medium.glb";
    override readonly width = 3.18;
    override readonly length = 6.98;
    override readonly height = 1.84;
    override readonly drawbar: Vec3 = [0, 0.49, 3.35];
    override readonly mounted = true;
    override readonly mass = 2300;
    readonly workingWidth = 2.7;
    readonly tools = 6;
}

/** Two ploughs in one: six pairs of bodies ahead of its wheels and six behind. */
export class TwelveFurrowPlough extends Plough {
    readonly model = "Twelve-furrow plough";
    override readonly asset = "models/plough-large.glb";
    override readonly width = 2.94;
    override readonly length = 13.2;
    override readonly height = 2.04;
    override readonly drawbar: Vec3 = [0, 0.49, 6.5];
    override readonly axle = -0.395;
    override readonly mass = 5800;
    readonly workingWidth = 5.4;
    readonly tools = 12;
}

/** Three rows of tines, levelling discs and a roller, on the tractor's arms. */
export class SmallCultivator extends Cultivator {
    readonly model = "Stubble cultivator 3.5 m";
    override readonly asset = "models/cultivator-small.glb";
    override readonly width = 3.5;
    override readonly length = 3.84;
    override readonly height = 1.58;
    override readonly drawbar: Vec3 = [0, 0.49, 1.65];
    override readonly mounted = true;
    override readonly mass = 1450;
    readonly workingWidth = 3.5;
    readonly tools = 12;
}

/** Two rows of discs ahead of the tines, and a double roller. */
export class MediumCultivator extends Cultivator {
    readonly model = "Stubble cultivator 6 m";
    override readonly asset = "models/cultivator-medium.glb";
    override readonly width = 4.16;
    override readonly length = 6.84;
    override readonly height = 2.91;
    override readonly drawbar: Vec3 = [0, 0.49, 4.0];
    override readonly axle = -1.4;
    override readonly mass = 9200;
    readonly workingWidth = 6;
    readonly tools = 22;
}

/** Four rows of tines and a double roller. */
export class LargeCultivator extends Cultivator {
    readonly model = "Stubble cultivator 9 m";
    override readonly asset = "models/cultivator-large.glb";
    override readonly width = 4.26;
    override readonly length = 6.84;
    override readonly height = 4.37;
    override readonly drawbar: Vec3 = [0, 0.49, 4.1];
    override readonly axle = -1.2;
    override readonly mass = 9700;
    readonly workingWidth = 9;
    readonly tools = 33;
}

/** Two rows of discs and a roller, on the tractor's arms. */
export class SmallDiscHarrow extends DiscHarrow {
    readonly model = "Disc harrow 3.5 m";
    override readonly asset = "models/disc-small.glb";
    override readonly width = 3.58;
    override readonly length = 3.4;
    override readonly height = 1.58;
    override readonly drawbar: Vec3 = [0, 0.49, 1.5];
    override readonly mounted = true;
    override readonly mass = 2000;
    readonly workingWidth = 3.5;
    readonly tools = 28;
}

/** A levelling board, two rows of discs and a steel roller. */
export class MediumDiscHarrow extends DiscHarrow {
    readonly model = "Disc harrow 6 m";
    override readonly asset = "models/disc-medium.glb";
    override readonly width = 4.06;
    override readonly length = 4.84;
    override readonly height = 3.13;
    override readonly drawbar: Vec3 = [0, 0.49, 3.4];
    override readonly axle = -0.95;
    override readonly mass = 5400;
    readonly workingWidth = 6;
    readonly tools = 52;
}

/** Two rows of discs and a double roller, on tandem wheels. Its wings fold twice. */
export class LargeDiscHarrow extends DiscHarrow {
    readonly model = "Disc harrow 12 m";
    override readonly asset = "models/disc-large.glb";
    override readonly width = 4.02;
    override readonly length = 6.54;
    override readonly height = 3.96;
    override readonly drawbar: Vec3 = [0, 0.49, 4.6];
    override readonly axle = -0.7;
    override readonly mass = 11900;
    readonly workingWidth = 12;
    readonly tools = 96;
}

/** Four rows of spring tines and two crumbler rollers, on the tractor's arms. */
export class SmallSeedbedCultivator extends SeedbedCultivator {
    readonly model = "Seedbed cultivator 4 m";
    override readonly asset = "models/seedbed-small.glb";
    override readonly width = 3.34;
    override readonly length = 2.8;
    override readonly height = 1.58;
    override readonly drawbar: Vec3 = [0, 0.49, 1.95];
    override readonly mounted = true;
    override readonly mass = 1900;
    readonly workingWidth = 4;
    readonly tools = 47;
}

/** Five rows of spring tines between levelling boards. */
export class MediumSeedbedCultivator extends SeedbedCultivator {
    readonly model = "Seedbed cultivator 8 m";
    override readonly asset = "models/seedbed-medium.glb";
    override readonly width = 3.68;
    override readonly length = 5.78;
    override readonly height = 3.87;
    override readonly drawbar: Vec3 = [0, 0.49, 3.7];
    override readonly axle = -1.2;
    override readonly mass = 5200;
    readonly workingWidth = 8;
    readonly tools = 80;
}

/** Five rows of spring tines between levelling boards, on tandem wheels. Its wings fold twice. */
export class LargeSeedbedCultivator extends SeedbedCultivator {
    readonly model = "Seedbed cultivator 12 m";
    override readonly asset = "models/seedbed-large.glb";
    override readonly width = 3.68;
    override readonly length = 7.54;
    override readonly height = 3.99;
    override readonly drawbar: Vec3 = [0, 0.49, 4.5];
    override readonly axle = -1.5;
    override readonly mass = 8500;
    readonly workingWidth = 12;
    readonly tools = 125;
}

// Fertilizer spreaders and sprayers in three sizes each (`public/models/`, in meters, written by `tools/models/build.ts`).

/** A compact spreader on the tractor's arms. */
export class SmallSpreader extends Spreader {
    readonly model = "Fertilizer spreader 12 m";
    override readonly asset = "models/spreader-small.glb";
    override readonly width = 2.1;
    override readonly length = 2.12;
    override readonly height = 1.6;
    override readonly drawbar: Vec3 = [0, 0.49, 1.2];
    override readonly mounted = true;
    override readonly mass = 350;
    readonly tank = 1000;
    readonly spreadingWidth = 12;
    readonly discs: Vec3 = [0, 0.73, -0.33];
}

/** A tall covered hopper with two wide-throwing discs, on the tractor's arms. */
export class MediumSpreader extends Spreader {
    readonly model = "Fertilizer spreader 24 m";
    override readonly asset = "models/spreader-medium.glb";
    override readonly width = 3.24;
    override readonly length = 2.64;
    override readonly height = 2.4;
    override readonly drawbar: Vec3 = [0, 0.49, 1.45];
    override readonly mounted = true;
    override readonly mass = 800;
    readonly tank = 3000;
    readonly spreadingWidth = 24;
    readonly discs: Vec3 = [0, 0.77, -0.5];
}

/** A trailed bulk spreader, with a belt along the floor of its hopper. */
export class LargeSpreader extends Spreader {
    readonly model = "Fertilizer spreader 36 m";
    override readonly asset = "models/spreader-large.glb";
    override readonly width = 2.76;
    override readonly length = 7.7;
    override readonly height = 3.07;
    override readonly drawbar: Vec3 = [0, 0.49, 4.1];
    override readonly axle = -0.55;
    override readonly mass = 6500;
    readonly tank = 8000;
    readonly spreadingWidth = 36;
    readonly discs: Vec3 = [0, 0.8, -2.95];
}

/** A tank on the tractor's arms, with a boom that folds up beside it. */
export class SmallSprayer extends Sprayer {
    readonly model = "Field sprayer 12 m";
    override readonly asset = "models/sprayer-small.glb";
    override readonly width = 3.05;
    override readonly length = 1.92;
    override readonly height = 3.09;
    override readonly drawbar: Vec3 = [0, 0.49, 1.35];
    override readonly mounted = true;
    override readonly mass = 700;
    readonly tank = 1000;
    readonly boomWidth = 12;
    readonly boom = -0.42;
}

/** A trailed tank on one axle, with a boom that folds along its sides. */
export class MediumSprayer extends Sprayer {
    readonly model = "Field sprayer 24 m";
    override readonly asset = "models/sprayer-medium.glb";
    override readonly width = 3.1;
    override readonly length = 7.4;
    override readonly height = 2.97;
    override readonly drawbar: Vec3 = [0, 0.49, 4.35];
    override readonly axle = -0.95;
    override readonly mass = 4500;
    readonly tank = 4000;
    readonly boomWidth = 24;
    readonly boom = -2.72;
}

/** A small tank on one axle. */
export class SmallWaterTanker extends WaterTanker {
    readonly model = "Water tanker 8,000 L";
    override readonly asset = "models/water-tanker-small.glb";
    override readonly width = 2.93;
    override readonly length = 6.27;
    override readonly height = 3.02;
    override readonly drawbar: Vec3 = [0, 0.49, 3.7];
    override readonly axle = -0.45;
    override readonly mass = 3800;
    readonly tank = 8000;
    readonly boomWidth = 12;
    readonly boom = -2.42;
}

/** A long tank on two axles, with a boom that folds along its sides in three sections. Full, it takes one of the larger tractors. */
export class TandemWaterTanker extends WaterTanker {
    readonly model = "Water tanker";
    override readonly asset = "models/water-tanker.glb";
    override readonly width = 3.27;
    override readonly length = 8;
    override readonly height = 3.01;
    override readonly drawbar: Vec3 = [0, 0.49, 4.6];
    override readonly axle = -0.72;
    override readonly mass = 7000;
    readonly tank = 16_000;
    readonly boomWidth = 24;
    readonly boom = -3.25;
}

/** A long tank on three axles, too heavy for most tractors when it is full. */
export class LargeWaterTanker extends WaterTanker {
    readonly model = "Water tanker 24,000 L";
    override readonly asset = "models/water-tanker-large.glb";
    override readonly width = 3.27;
    override readonly length = 10.2;
    override readonly height = 3.27;
    override readonly drawbar: Vec3 = [0, 0.49, 5.6];
    override readonly axle = -0.65;
    override readonly mass = 9000;
    readonly tank = 24_000;
    readonly boomWidth = 36;
    readonly boom = -4.45;
}

/** A small sprayer with its engine at the front. */
export class CompactSelfPropelledSprayer extends SelfPropelledSprayer {
    readonly model = "Self-propelled sprayer 24 m";
    override readonly asset = "models/sprayer-self-small.glb";
    override readonly width = 3.3;
    override readonly length = 6.7;
    override readonly height = 3.38;
    readonly power = 180;
    readonly mass = 8000;
    readonly tank = 3000;
    readonly boomWidth = 24;
    readonly boom = -3;
}

/** The cab sits ahead of the tank and the engine behind it, high above the crop. */
export class LargeSprayer extends SelfPropelledSprayer {
    readonly model = "Self-propelled sprayer 36 m";
    override readonly asset = "models/sprayer-large.glb";
    override readonly width = 3.24;
    override readonly length = 7.56;
    override readonly height = 3.66;
    readonly power = 280;
    readonly mass = 11500;
    readonly tank = 5000;
    readonly boomWidth = 36;
    readonly boom = -3.72;
}

/** The widest boom there is. */
export class WideSelfPropelledSprayer extends SelfPropelledSprayer {
    readonly model = "Self-propelled sprayer 48 m";
    override readonly asset = "models/sprayer-self-large.glb";
    override readonly width = 3.32;
    override readonly length = 9;
    override readonly height = 3.88;
    readonly power = 380;
    readonly mass = 16_000;
    readonly tank = 8000;
    readonly boomWidth = 48;
    readonly boom = -4.42;
}

// A mower for grass, balers in three sizes and the trailers for what they make (`public/models/`, in meters, with a `Hitch` node at the
// drawbar). A baler's `Pickup` and `Flywheel` nodes turn as it works.

/** A light mower on the tractor's arms. */
export class SmallDiscMower extends Mower {
    readonly model = "Disc mower 2.1 m";
    override readonly asset = "models/mower-small.glb";
    override readonly width = 2.34;
    override readonly length = 2.5;
    override readonly height = 1.33;
    readonly drawbar: Vec3 = [0, 0.49, 1.25];
    readonly axle = -0.3;
    readonly mass = 650;
    override readonly mounted = true;
    override readonly powerNeeded = 40;
    readonly cuttingWidth = 2.1;
    readonly bar = 0.07;
    protected override readonly reelLift = 0;

    override parts(): VehiclePart[] {
        return [{ offset: [0, 0.5, -0.2], size: [2.2, 0.6, 1.3], color: this.color }, { offset: [0, 0.6, 0.85], size: [0.8, 0.8, 0.6], color: this.color }];
    }
}

/** Rides behind the tractor on two wheels: a bar of discs under a hood, with a reel over it (`mower.glb`, with a `Reel` node). */
export class DiscMower extends Mower {
    readonly model = "Disc mower";
    override readonly asset = "models/mower.glb";
    override readonly width = 3.4;
    override readonly length = 5.44;
    override readonly height = 1.53;
    readonly drawbar: Vec3 = [0, 0.49, 3.6];
    readonly axle = -1.3;
    readonly mass = 2200;
    override readonly powerNeeded = 60;
    readonly cuttingWidth = 3.1;
    readonly bar = -0.22;

    override parts(): VehiclePart[] {
        return [
            { offset: [0, 0.75, -0.3], size: [3.2, 0.7, 1.5], color: this.color },
            { offset: [0, 0.3, 0.55], size: [3.1, 0.2, 0.3], color: [0.2, 0.2, 0.2] },
            { offset: [0, 0.55, 2.1], size: [0.2, 0.2, 3.1], color: this.color },
            ...[-1, 1].map((side): VehiclePart => ({ offset: [side * 1.42, 0.44, -1.3], size: [0.3, 0.88, 0.88], color: [0.08, 0.08, 0.08] })),
        ];
    }
}

/** Three mowers in one: its wings stand up on the road and lie down to cut. */
export class LargeDiscMower extends Mower {
    readonly model = "Disc mower 8.7 m";
    override readonly asset = "models/mower-large.glb";
    override readonly width = 4.82;
    override readonly length = 6.95;
    override readonly height = 3.54;
    readonly drawbar: Vec3 = [0, 0.49, 4.6];
    readonly axle = -1.75;
    readonly mass = 5200;
    override readonly powerNeeded = 200;
    override readonly folds = true;
    readonly cuttingWidth = 8.7;
    readonly bar = 0.1;
    protected override readonly reelLift = 0.1;

    override parts(): VehiclePart[] {
        return [
            { offset: [0, 0.6, 0], size: [3.2, 0.7, 1.4], color: this.color },
            ...[-1, 1].map((side): VehiclePart => ({ offset: [side * 2, 2.1, 0], size: [0.7, 2.7, 1.4], color: this.color })),
            { offset: [0, 0.55, 2.6], size: [0.2, 0.2, 4], color: this.color },
        ];
    }
}

/** Makes small bales a person can lift. Its chamber runs along the left, fed from the pickup beside it. */
export class SmallBaler extends Baler {
    readonly model = "Small baler";
    override readonly asset = "models/baler-small.glb";
    override readonly width = 3.5;
    override readonly length = 6;
    override readonly height = 1.5;
    override readonly color: [number, number, number] = [0.7, 0.13, 0.11];
    readonly drawbar: Vec3 = [0, 0.49, 3.1];
    readonly axle = -0.32;
    readonly mass = 2100;
    override readonly workingSpeed = 2.5;
    readonly pickupWidth = 1.8;
    readonly pickupAt = 1;
    readonly powerNeeded = 45;
    readonly bales: BaleKind = "small";
    readonly chute: Point2 = [1.18, -3.6];
}

/** An older large square baler: a tall square hood, and an open chamber with an arch over it. */
export class MediumBaler extends Baler {
    readonly model = "Medium baler";
    override readonly asset = "models/baler-medium.glb";
    override readonly width = 2.5;
    override readonly length = 8.7;
    override readonly height = 2.72;
    readonly drawbar: Vec3 = [0, 0.49, 4.45];
    readonly axle = -1;
    readonly mass = 6500;
    override readonly workingSpeed = 3.5;
    readonly pickupWidth = 1.83;
    readonly pickupAt = 1.55;
    readonly powerNeeded = 120;
    readonly bales: BaleKind = "medium";
    readonly chute: Point2 = [0, -5.5];
}

/** A large square baler that presses heavier bales, faster, behind a stronger tractor. */
export class LargeBaler extends Baler {
    readonly model = "Large baler";
    override readonly asset = "models/baler-large.glb";
    override readonly width = 3;
    override readonly length = 10.1;
    override readonly height = 3.04;
    override readonly color: [number, number, number] = [0.81, 0.57, 0.13];
    readonly drawbar: Vec3 = [0, 0.49, 5];
    readonly axle = -1.35;
    readonly mass = 9400;
    override readonly workingSpeed = 5;
    readonly pickupWidth = 2.35;
    readonly pickupAt = 1.95;
    readonly powerNeeded = 200;
    readonly bales: BaleKind = "large";
    readonly chute: Point2 = [0, -6.2];
}

/** Seconds the arm takes to put a bale on the bed. */
const ARM_TIME = 1.6;
/** Radians it turns to do so, about its hinge on the left rail. */
const ARM_TURN = 2.6;
const ARM_HINGE: Vec3 = [1.32, 1, 2.35];
/** Radians the bed tips to for the bales to be set down, and per second on the way. */
const BED_TIP = 0.35;
const BED_SPEED = 0.15;

/**
 * Picks bales up off the field: its arm (the `Arm` node) slides out on the left, takes each one as the trailer drives
 * past it, and turns it over onto the bed. The bed (`Bed`) tips to set them down.
 */
export class SelfLoadingBaleTrailer extends BaleTrailer {
    readonly model = "Self-loading bale trailer";
    override readonly asset = "models/bale-loader.glb";
    override readonly width = 2.6;
    override readonly length = 7.9;
    override readonly height = 3;
    override readonly color: [number, number, number] = [0.12, 0.31, 0.56];
    readonly drawbar: Vec3 = [0, 0.49, 5.35];
    readonly axle = -1.3;
    readonly mass = 5000;
    readonly cargoCapacity = 9000;
    readonly deck: Deck = { width: 2.4, length: 7.2, height: 3.2, floor: 1.2, middle: -0.2 };
    override readonly selfLoading = true;
    /** x and z of the middle of a bale the arm takes */
    readonly reach: Point2 = [2.08, 2.35];

    /** set by the job: whether the arm is to be out */
    collecting = false;
    /** set to tip the bed */
    raised = false;
    /** radians it is tipped now, and when it is all the way up */
    tip = 0;
    readonly tipped = BED_TIP;
    /** 0 stowed under the bed, 1 out beside it */
    armOut = 0;
    /** how far the bale on the arm is on its way up, or null with none on it */
    private swing: number | null = null;
    /** how far the empty arm is up, 0..1 */
    private arm = 0;

    /** Whether the arm is where it is to be, and has nothing on it. */
    get ready(): boolean {
        return this.swing === null && this.arm === 0 && this.armOut === (this.collecting ? 1 : 0);
    }

    /** Take a bale off the ground beside it. */
    pickUp(kind: BaleKind, good: BaleGood = "straw"): void {
        this.kind = kind;
        this.good = good;
        this.count++;
        this.swing = 0;
    }

    override place(at: Point2, heading = 0): this {
        this.collecting = this.raised = false;
        this.armOut = this.arm = this.tip = 0;
        this.swing = null;
        return super.place(at, heading);
    }

    protected override tick(step: number): void {
        super.tick(step);
        if (this.swing !== null) {
            this.arm = this.swing = Math.min(1, this.swing + step / ARM_TIME);
            if (this.swing === 1) this.swing = null;
        } else this.arm = Math.max(0, this.arm - step / (ARM_TIME * 0.6));
        const out = this.collecting ? 1 : 0;
        if (this.arm === 0) this.armOut += Math.max(-step / 2, Math.min(step / 2, out - this.armOut));
        this.tip = Math.max(0, Math.min(BED_TIP, this.tip + (this.raised ? BED_SPEED : -BED_SPEED) * step));
    }

    private get turned(): Quat {
        return axisAngle([0, 0, 1], ARM_TURN * this.arm);
    }

    override nodeMotion(node: RigNode): Quat | null {
        if (node.name === "Arm") return this.turned;
        if (node.name === "Bed") return axisAngle([1, 0, 0], -this.tip);
        return super.nodeMotion(node);
    }

    override nodeShift(node: RigNode): Vec3 | null {
        return node.name === "Arm" ? [-0.95 * (1 - this.armOut), -0.02, 0] : super.nodeShift(node);
    }

    /** The last one may still be on the arm; the rest lie on the bed, however it is tipped. */
    override balePoses(): Pose[] {
        const back: Vec3 = [0, 1.1, -3.8];
        const bed: Pose = { translation: back, rotation: axisAngle([1, 0, 0], -this.tip), scale: 1 };
        const poses = super.balePoses().map((pose) => (this.tip === 0 ? pose : compose(bed, { ...pose, translation: [pose.translation[0], pose.translation[1] - back[1], pose.translation[2] - back[2]] })));
        if (this.swing === null || poses.length === 0) return poses;
        const held: Vec3 = [this.reach[0] - ARM_HINGE[0], 0.15 + 0.4 - ARM_HINGE[1], 0];
        poses[poses.length - 1] = compose({ translation: ARM_HINGE, rotation: this.turned, scale: 1 }, { translation: held, rotation: IDENTITY, scale: 1 });
        return poses;
    }
}

/** A plain flat trailer with a board at each end: takes bales by road. */
export class FlatBaleTrailer extends BaleTrailer {
    readonly model = "Bale trailer";
    override readonly asset = "models/bale-trailer.glb";
    override readonly width = 2.6;
    override readonly length = 9.8;
    override readonly height = 2.4;
    override readonly color: [number, number, number] = [0.7, 0.13, 0.11];
    readonly drawbar: Vec3 = [0, 0.49, 6.2];
    readonly axle = -1.5;
    readonly mass = 3500;
    readonly cargoCapacity = 10000;
    readonly deck: Deck = { width: 2.4, length: 9.6, height: 3.2, floor: 1.05, middle: 0 };
}

/** Every vehicle model, for menus and lookups. */
export const VEHICLE_MODELS = [
    CombineHarvester,
    CompactCombine,
    MediumCombine,
    LargeCombine,
    UtilityTractor,
    RowCropTractor,
    LoaderRowCropTractor,
    TrackedTractor,
    WheelLoader,
    GrainTruck,
    SmallSemiTruck,
    LargeSemiTruck,
    SmallGrainTrailer,
    GrainTrailer,
    LargeGrainTrailer,
    ShortGrainSemiTrailer,
    LongGrainSemiTrailer,
    MilkSemiTrailer,
    BoxSemiTrailer,
    SmallSeedDrill,
    MediumSeedDrill,
    LargeSeedDrill,
    FourFurrowPlough,
    SixFurrowPlough,
    TwelveFurrowPlough,
    SmallCultivator,
    MediumCultivator,
    LargeCultivator,
    SmallDiscHarrow,
    MediumDiscHarrow,
    LargeDiscHarrow,
    SmallSeedbedCultivator,
    MediumSeedbedCultivator,
    LargeSeedbedCultivator,
    SmallSpreader,
    MediumSpreader,
    LargeSpreader,
    SmallSprayer,
    MediumSprayer,
    CompactSelfPropelledSprayer,
    LargeSprayer,
    WideSelfPropelledSprayer,
    SmallDiscMower,
    DiscMower,
    LargeDiscMower,
    SmallWaterTanker,
    TandemWaterTanker,
    LargeWaterTanker,
    SmallBaler,
    MediumBaler,
    LargeBaler,
    SelfLoadingBaleTrailer,
    FlatBaleTrailer,
    SmallFeedMixer,
    MediumFeedMixer,
    LargeFeedMixer,
    SmallStrawBlower,
    MediumStrawBlower,
    LargeStrawBlower,
    SmallMilkTanker,
    MilkTanker,
    LargeMilkTanker,
    SmallLivestockHauler,
    LivestockHauler,
    LargeLivestockHauler,
    SmallManureSpreader,
    TrailedManureSpreader,
    LargeManureSpreader,
    GrainHeader,
    DraperHeader,
    ShortHeaderWagon,
    LongHeaderWagon,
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
    LoaderRowCropTractor,
    TrackedTractor,
    WheelLoader,
    GrainTruck,
    SmallSemiTruck,
    LargeSemiTruck,
    SmallGrainTrailer,
    GrainTrailer,
    LargeGrainTrailer,
    ShortGrainSemiTrailer,
    LongGrainSemiTrailer,
    MilkSemiTrailer,
    BoxSemiTrailer,
    SmallSeedDrill,
    MediumSeedDrill,
    LargeSeedDrill,
    FourFurrowPlough,
    SixFurrowPlough,
    TwelveFurrowPlough,
    SmallCultivator,
    MediumCultivator,
    LargeCultivator,
    SmallDiscHarrow,
    MediumDiscHarrow,
    LargeDiscHarrow,
    SmallSeedbedCultivator,
    MediumSeedbedCultivator,
    LargeSeedbedCultivator,
    SmallSpreader,
    MediumSpreader,
    LargeSpreader,
    SmallSprayer,
    MediumSprayer,
    CompactSelfPropelledSprayer,
    LargeSprayer,
    WideSelfPropelledSprayer,
    SmallDiscMower,
    DiscMower,
    LargeDiscMower,
    SmallWaterTanker,
    TandemWaterTanker,
    LargeWaterTanker,
    SmallBaler,
    MediumBaler,
    LargeBaler,
    SelfLoadingBaleTrailer,
    FlatBaleTrailer,
    SmallFeedMixer,
    MediumFeedMixer,
    LargeFeedMixer,
    SmallStrawBlower,
    MediumStrawBlower,
    LargeStrawBlower,
    SmallMilkTanker,
    MilkTanker,
    LargeMilkTanker,
    SmallLivestockHauler,
    LivestockHauler,
    LargeLivestockHauler,
    SmallManureSpreader,
    TrailedManureSpreader,
    LargeManureSpreader,
] as const;
