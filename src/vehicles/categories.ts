import { axisAngle, type Quat } from "./rig";
import { type RigNode, Vehicle, type VehiclePart } from "./vehicle";

/**
 * Category base classes: one per kind of vehicle, each setting the standard values for its kind on top of
 * `Vehicle`'s. A concrete model (see `./models`) extends one of these and overrides what differs.
 */

/** Cuts and threshes a crop as it drives over it, collecting grain in its tank. */
export abstract class Harvester extends Vehicle {
    readonly category = "harvester" as const;
    override readonly topSpeed: number = 7;
    override readonly workingSpeed: number = 4;
    override readonly acceleration: number = 1;
    override readonly turnSpeed: number = 1.8;
    override readonly width: number = 3.5;
    override readonly length: number = 8;
    override readonly height: number = 3.6;
    override readonly color: [number, number, number] = [0.62, 0.08, 0.05];
    override readonly fuelCapacity: number = 750;
    override readonly fuelPerKm: number = 6;
    /** combines steer with their rear wheels */
    override readonly steering: "front" | "rear" = "rear";

    /** meters cut in one pass: the header's width */
    readonly harvestWidth: number = 6;
    /** liters of grain the tank holds */
    readonly grainTankCapacity: number = 9000;
    /** liters per second when emptying the tank into a trailer or truck */
    readonly unloadRate: number = 120;
    /** sRGB 0–1 header color */
    readonly headerColor: [number, number, number] = [0.85, 0.72, 0.12];

    /** Model nodes that move: the reel and the header's cross auger turn while cutting; the unloading auger swings out to unload. */
    readonly reelNode: string = "Reel";
    readonly headerAugerNode: string = "Header_Auger";
    readonly unloadingAugerNode: string = "Unloading_Auger";
    /** radians per second the reel and the header auger turn while cutting */
    readonly reelSpeed: number = 3;
    readonly headerAugerSpeed: number = 9;

    /** liters of grain in the tank */
    grain = 0;
    /** set while emptying the tank: the unloading auger swings out to the left */
    unloading = false;
    /** 0 folded along the body, 1 swung out */
    augerOut = 0;
    reelAngle = 0;
    headerAugerAngle = 0;

    protected override tick(step: number): void {
        super.tick(step);
        // The header spins up and down over about a second.
        const spin = Math.min(1, Math.max(0, this.headerSpin + (this.working ? step : -step)));
        this.headerSpin = spin;
        this.reelAngle += this.reelSpeed * spin * step;
        this.headerAugerAngle += this.headerAugerSpeed * spin * step;
        const target = this.unloading ? 1 : 0;
        this.augerOut += Math.max(-step / 3, Math.min(step / 3, target - this.augerOut));
    }
    private headerSpin = 0;

    protected override nodeMotion(node: RigNode): Quat | null {
        // The reel's top runs forward, sweeping the crop back onto the cutter bar.
        if (node.name === this.reelNode) return axisAngle([1, 0, 0], this.reelAngle);
        if (node.name === this.headerAugerNode) return axisAngle([1, 0, 0], -this.headerAugerAngle);
        // Folded, it points back along the body; swung out, to the left (+x).
        if (node.name === this.unloadingAugerNode) return axisAngle([0, 1, 0], (-Math.PI / 2) * this.augerOut);
        return super.nodeMotion(node);
    }

    /** The body, plus the header across the front at harvest width. */
    override parts(): VehiclePart[] {
        const headerLength = 1.4;
        return [
            ...super.parts(),
            {
                offset: [0, 0.6, this.length / 2 + headerLength / 2 - 0.2],
                size: [this.harvestWidth, 1, headerLength],
                color: this.headerColor,
            },
        ];
    }

    /** Front to back, header included. */
    get reach(): number {
        return this.length + 1.2;
    }
}

/** Pulls and powers implements: ploughs, seed drills, trailers. */
export abstract class Tractor extends Vehicle {
    readonly category = "tractor" as const;
    override readonly topSpeed: number = 11;
    override readonly workingSpeed: number = 3;
    override readonly acceleration: number = 2;
    override readonly turnSpeed: number = 2.5;
    override readonly width: number = 2.5;
    override readonly length: number = 4.8;
    override readonly height: number = 3;
    override readonly color: [number, number, number] = [0.12, 0.42, 0.16];
    override readonly fuelCapacity: number = 400;
    override readonly fuelPerKm: number = 3;

    /** engine power, horsepower */
    readonly power: number = 180;
    /** heaviest load it can tow, kg */
    readonly towCapacity: number = 14000;
    /** widest implement it can pull, meters */
    readonly maxImplementWidth: number = 6;
}

/** Carries harvested goods from the field to storage on roads. */
export abstract class Truck extends Vehicle {
    readonly category = "truck" as const;
    override readonly topSpeed: number = 22;
    override readonly workingSpeed: number = 4;
    override readonly acceleration: number = 1.2;
    override readonly turnSpeed: number = 3;
    override readonly width: number = 2.5;
    override readonly length: number = 9;
    override readonly height: number = 3.5;
    override readonly color: [number, number, number] = [0.18, 0.32, 0.6];
    override readonly fuelCapacity: number = 500;
    override readonly fuelPerKm: number = 3.5;

    /** most cargo it carries, kg */
    readonly cargoCapacity: number = 24000;
    /** cargo space, m³ */
    readonly cargoVolume: number = 40;
    /** liters per second when tipping its load */
    readonly unloadRate: number = 400;

    /** kg on board */
    cargo = 0;
}

/** Keeps the other vehicles going: fuel, repairs, transport. */
export abstract class Support extends Vehicle {
    readonly category = "support" as const;
    override readonly topSpeed: number = 16;
    override readonly workingSpeed: number = 3;
    override readonly acceleration: number = 2;
    override readonly turnSpeed: number = 3.5;
    override readonly width: number = 2.2;
    override readonly length: number = 5.5;
    override readonly height: number = 2.6;
    override readonly color: [number, number, number] = [0.85, 0.85, 0.82];
    override readonly fuelCapacity: number = 120;
    override readonly fuelPerKm: number = 1.2;

    /** how close another vehicle must be to be served, meters */
    readonly serviceRange: number = 8;
    /** liters of fuel it can hand out */
    readonly supplyCapacity: number = 2000;
    /** liters per second when refuelling another vehicle */
    readonly supplyRate: number = 5;

    /** liters left to hand out */
    supply = 0;
}
