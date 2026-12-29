import type { Good } from "../goods";
import type { BedSpace } from "./bed";
import { BoxTrailer, Tanker } from "./cargo";
import { SemiTruck, Trailer } from "./categories";
import type { Vec3 } from "./rig";
import type { VehiclePart } from "./vehicle";

/**
 * Semi-trucks and what goes on them (`tools/models/semis.ts` writes their models, in meters). The front of a
 * semi-trailer rests on the plate over the truck's rear axles, so its pin is under it, not ahead of it. The `Hitch`
 * node is where the two meet, and the `Legs` node what a trailer stands on by itself.
 */

/** How high the plate is. */
const PLATE = 1.15;
const TYRE: VehiclePart["color"] = [0.06, 0.06, 0.07];
const FRAME: VehiclePart["color"] = [0.2, 0.21, 0.23];

/** A pair of wheels at each of some places along a machine. */
const axles = (...at: number[]): VehiclePart[] => at.flatMap((z) => [-1, 1].map((side): VehiclePart => ({ offset: [side * 1.02, 0.5, z], size: [0.4, 1, 1], color: TYRE })));

/** A two-axle truck with a short cab, for all but the long trailer. */
export class SmallSemiTruck extends SemiTruck {
    readonly model = "Small semi-truck";
    override readonly asset = "models/semi-small.glb";
    override readonly length = 6;
    override readonly height = 3.05;
    override readonly color: [number, number, number] = [0.72, 0.13, 0.11];
    override readonly fuelPerKm = 3.5;
    readonly power = 330;
    readonly towCapacity = 32000;
    readonly hitch: Vec3 = [0, PLATE, -1.3];

    override parts(): VehiclePart[] {
        return [{ offset: [0, 1.75, 1.95], size: [2.45, 2.5, 2.1], color: this.color }, { offset: [0, 0.8, -1], size: [1, 0.4, 4], color: FRAME }, ...axles(1.75, -1.55)];
    }
}

/** A three-axle truck with a high sleeper cab. It is the only one for the long trailer. */
export class LargeSemiTruck extends SemiTruck {
    readonly model = "Large semi-truck";
    override readonly asset = "models/semi-large.glb";
    override readonly length = 7.2;
    override readonly height = 3.75;
    override readonly color: [number, number, number] = [0.11, 0.29, 0.61];
    override readonly fuelCapacity = 900;
    override readonly fuelPerKm = 4.5;
    readonly power = 540;
    readonly towCapacity = 42000;
    readonly hitch: Vec3 = [0, PLATE, -2.05];

    override parts(): VehiclePart[] {
        return [{ offset: [0, 2.1, 2.35], size: [2.5, 3.2, 2.5], color: this.color }, { offset: [0, 0.8, -1.2], size: [1, 0.4, 4.6], color: FRAME }, ...axles(2.3, -1.4, -2.75)];
    }
}

/** A tipper on two axles, for either truck. Its `Bed` and `Tailgate` hinge as the grain truck's do. */
export class ShortGrainSemiTrailer extends Trailer {
    readonly model = "Short grain semi-trailer";
    override readonly category = "semi-trailer" as const;
    override readonly coupling = "plate";
    override readonly asset = "models/semi-tipper-short.glb";
    override readonly width = 2.55;
    override readonly length = 8.6;
    override readonly height = 2.72;
    override readonly color: [number, number, number] = [0.13, 0.42, 0.22];
    override readonly drawbar: Vec3 = [0, PLATE, 3.4];
    override readonly axle = -2.4;
    override readonly mass = 5000;
    override readonly cargoCapacity = 20000;
    override readonly space: BedSpace = { bottom: 2.4, top: 2.4, height: 1.35, from: 0.05, to: 8.25, floor: 0.05 };

    override parts(): VehiclePart[] {
        return [{ offset: [0, 1.95, 0], size: [this.width, 1.5, this.length], color: this.color }, ...axles(-1.75, -3.05)];
    }
}

/** A long tipper on three axles, which takes the large truck. */
export class LongGrainSemiTrailer extends Trailer {
    readonly model = "Long grain semi-trailer";
    override readonly category = "semi-trailer" as const;
    override readonly coupling = "plate";
    override readonly asset = "models/semi-tipper-long.glb";
    override readonly width = 2.55;
    override readonly length = 12.2;
    override readonly height = 2.79;
    override readonly color: [number, number, number] = [0.62, 0.65, 0.66];
    override readonly drawbar: Vec3 = [0, PLATE, 5.2];
    override readonly axle = -3.4;
    override readonly mass = 7500;
    override readonly cargoCapacity = 31000;
    override readonly space: BedSpace = { bottom: 2.42, top: 2.42, height: 1.42, from: 0.05, to: 11.85, floor: 0.05 };

    override parts(): VehiclePart[] {
        return [{ offset: [0, 2, 0], size: [this.width, 1.55, this.length], color: this.color }, ...axles(-2.1, -3.4, -4.7)];
    }
}

/** A long steel barrel for milk alone. */
export class MilkSemiTrailer extends Tanker {
    readonly model = "Milk semi-trailer";
    override readonly category = "semi-trailer" as const;
    override readonly coupling = "plate";
    override readonly asset = "models/semi-milk.glb";
    override readonly width = 2.5;
    override readonly length = 10;
    override readonly height = 3.5;
    readonly drawbar: Vec3 = [0, PLATE, 4.1];
    readonly axle = -3;
    readonly mass = 6000;
    readonly tank = 24_000;

    override carries(good: Good): boolean {
        return good === "milk";
    }

    override parts(): VehiclePart[] {
        return [{ offset: [0, 2.3, 0], size: [2.1, 2.1, this.length], color: this.color }, ...axles(-2.35, -3.65)];
    }
}

/** A closed box for what the farm's productions make, on pallets. */
export class BoxSemiTrailer extends BoxTrailer {
    readonly model = "Box semi-trailer";
    override readonly coupling = "plate";
    override readonly asset = "models/semi-box.glb";
    override readonly width = 2.55;
    override readonly length = 12.2;
    override readonly height = 3.9;
    override readonly color: [number, number, number] = [0.9, 0.9, 0.87];
    readonly drawbar: Vec3 = [0, PLATE, 5.2];
    readonly axle = -3.4;
    readonly mass = 6500;
    readonly cargoCapacity = 22000;

    override parts(): VehiclePart[] {
        return [{ offset: [0, 2.55, 0], size: [this.width, 2.7, this.length], color: this.color }, ...axles(-2.1, -3.4, -4.7)];
    }
}
