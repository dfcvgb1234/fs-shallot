import type { Grain } from "../fields/crop-types";
import { axisAngle, type Quat } from "./rig";
import { type RigNode, Vehicle, type VehiclePart } from "./vehicle";

/**
 * What loads grain off a floor: a wheel loader, or a tractor with a front loader (`LoaderRowCropTractor` in ./models).
 * ./../haul/loading works them. In their models (`tools/models/loaders.ts`) `Loader_Arm` is hinged on the machine and
 * carries the `Bucket` at its end; at rest the bucket lies flat on the ground.
 */

/** Seconds the arms take from the ground to their highest, and the bucket from level to emptied. */
const RAISE_TIME = 3.5;
const TIP_TIME = 1.4;
/** Radians the bucket turns forward to empty, and how far back it is curled to hold what is in it, as a share of that. */
const TIP_ANGLE = 0.95;
export const CURLED = -0.4;

/** A loader's bucket: what is in it, and how it is to be held. */
export class Bucket {
    /** liters it holds */
    capacity = 0;
    /** liters in it, and of which grain */
    load = 0;
    crop: Grain = "wheat";
    /** where the arms are to go, 0 on the ground to 1 at the top */
    raise = 0;
    /** how the bucket is to be turned: 0 level, 1 emptied, below 0 curled back */
    tip = 0;

    /** Empty, and flat on the ground. */
    reset(): void {
        this.load = this.raise = this.tip = 0;
    }
}

const bucketOf = (capacity: number): Bucket => Object.assign(new Bucket(), { capacity });

/** A machine with a bucket on arms in front of it. */
export type Loader = Vehicle & {
    readonly bucket: Bucket;
    /** where the arms and the bucket are now, as `Bucket.raise` and `Bucket.tip` */
    armUp: number;
    tipped: number;
    /** meters from its middle to the bucket's edge on the ground, and to where the bucket empties with the arms up */
    readonly digsAt: number;
    readonly emptiesAt: number;
};

export const isLoader = (vehicle: Vehicle): vehicle is Loader => "bucket" in vehicle;

const toward = (from: number, to: number, step: number) => (from < to ? Math.min(to, from + step) : Math.max(to, from - step));

/** Move a loader's arms and bucket to where they are to go. */
export function moveArms(loader: Loader, seconds: number): void {
    loader.armUp = toward(loader.armUp, loader.bucket.raise, seconds / RAISE_TIME);
    loader.tipped = toward(loader.tipped, loader.bucket.tip, seconds / TIP_TIME);
}

/** Whether the arms and the bucket are where they are to go. */
export const armsStill = ({ armUp, tipped, bucket }: Loader): boolean => armUp === bucket.raise && tipped === bucket.tip;

/** The turn of the arms and of the bucket on them, or null for any other node. `range` is the angle the arms go through, radians. */
export function armMotion({ armUp, tipped }: Loader, node: RigNode, range: number): Quat | null {
    if (node.name === "Loader_Arm") return axisAngle([1, 0, 0], -range * armUp);
    // It stays level as the arms rise.
    if (node.name === "Bucket") return axisAngle([1, 0, 0], range * armUp + TIP_ANGLE * tipped);
    return null;
}

const TYRE: VehiclePart["color"] = [0.06, 0.06, 0.07];
const STEEL: VehiclePart["color"] = [0.2, 0.21, 0.23];

/** The boxes that arms and bucket are drawn with where there is no model: down, in front of the machine. */
export const loaderParts = (digsAt: number, width: number, reach: number): VehiclePart[] => [
    ...[-1, 1].map((side): VehiclePart => ({ offset: [side * 0.6, 1, digsAt - 1 - reach / 2], size: [0.16, 0.24, reach], color: STEEL })),
    { offset: [0, 0.45, digsAt - 0.5], size: [width, 0.9, 1], color: STEEL },
];

/** A wheel loader with a large bucket for light goods (`public/models/wheel-loader.glb`, in meters). It bends no further than it has to: its front wheels steer. */
export class WheelLoader extends Vehicle {
    readonly category = "loader" as const;
    readonly model = "Wheel loader";
    override readonly asset = "models/wheel-loader.glb";
    override readonly topSpeed = 10;
    override readonly workingSpeed = 3;
    override readonly acceleration = 2;
    override readonly turnSpeed = 2.5;
    override readonly width = 2.6;
    override readonly length = 7.2;
    override readonly height = 3.1;
    override readonly color: [number, number, number] = [0.86, 0.62, 0.1];
    override readonly fuelCapacity = 250;
    override readonly fuelPerKm = 5;
    override readonly engineSound = "sounds/tractor.mp3";

    readonly bucket = bucketOf(4000);
    armUp = 0;
    tipped = 0;
    readonly digsAt = 3.6;
    readonly emptiesAt = 3;

    protected override tick(step: number): void {
        super.tick(step);
        moveArms(this, step);
    }

    override nodeMotion(node: RigNode): Quat | null {
        return armMotion(this, node, ARM_RANGE.wheel) ?? super.nodeMotion(node);
    }

    override parts(): VehiclePart[] {
        return [
            { offset: [0, 1.4, -1.9], size: [2, 1.3, 3], color: this.color },
            { offset: [0, 2.3, -0.7], size: [1.5, 1.6, 1.5], color: [0.24, 0.33, 0.4] },
            ...[1.2, -1.8].flatMap((z) => [-1, 1].map((side): VehiclePart => ({ offset: [side * 1.02, 0.72, z], size: [0.56, 1.44, 1.44], color: TYRE }))),
            ...loaderParts(this.digsAt, this.width, 1.6),
        ];
    }
}

/** Radians that the arms of each machine go through, from the ground to their highest. */
export const ARM_RANGE = { wheel: 1.46, tractor: 0.95 };

/** The front loader a tractor can be bought with: 2,000 L. */
export const frontBucket = (): Bucket => bucketOf(2000);
