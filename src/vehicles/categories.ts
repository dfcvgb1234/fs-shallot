import type { World } from "@dylanebert/shallot";
import type { Point2 } from "../fields/geometry";
import { type BedSpace, TippingBed } from "./bed";
import { angleDelta, axisAngle, compose, IDENTITY, multiply, type Pose, type Quat, type Vec3 } from "./rig";
import { type RigNode, standingHeight, Vehicle, type VehiclePart } from "./vehicle";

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
    /** where grain leaves the swung-out unloading auger, in the vehicle's frame */
    readonly spout: Vec3 = [5.5, 3.2, 0];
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

    override place(at: Point2, heading = 0): this {
        this.unloading = false;
        this.augerOut = 0;
        return super.place(at, heading);
    }

    protected override tick(step: number): void {
        super.tick(step);
        // The header spins up and down over about a second.
        const spin = Math.min(1, Math.max(0, this.headerSpin + (this.working && !this.holding ? step : -step)));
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
    /** the drawbar pin, in the vehicle's frame */
    readonly hitch: Vec3 = [0, 0.49, -2.17];

    /** the trailer coupled to it, which follows wherever it drives */
    trailer: Trailer | null = null;

    /** Couple a trailer, standing straight behind. Returns false if one is on already or it is too heavy. */
    couple(trailer: Trailer): boolean {
        if (this.trailer || trailer.grossMass > this.towCapacity) return false;
        this.trailer = trailer;
        trailer.tractor = this;
        trailer.lineUp();
        return true;
    }

    override get towed(): number {
        const trailer = this.trailer;
        return trailer ? trailer.drawbar[2] + trailer.length / 2 - this.hitch[2] - this.length / 2 : 0;
    }

    override place(at: Point2, heading = 0): this {
        super.place(at, heading);
        this.trailer?.lineUp();
        return this;
    }

    override drive(path: Parameters<Vehicle["drive"]>[0]): void {
        const before = this.shownHeading;
        super.drive(path);
        // Setting off from a stand turns the tractor on the spot: let the body swing round instead of the
        // drawbar jumping sideways.
        if (this.trailer) this.shownHeading = before;
    }

    override advance(dt: number): number {
        const moved = super.advance(dt);
        // The last sub-step moved the tractor after its tick: close the gap.
        this.trailer?.follow();
        return moved;
    }

    protected override tick(step: number): void {
        super.tick(step);
        this.trailer?.follow();
    }

    override sync(world: World): void {
        super.sync(world);
        this.trailer?.sync(world);
    }
}

/** How far a trailer can swing from the tractor's line, radians, before its drawbar meets the wheels. */
const MAX_HITCH_ANGLE = 1.25;
/** Meters of reversing over which a trailer comes into line behind its tractor. */
const REVERSE_ALIGN = 4;

/**
 * Rides behind a tractor on its drawbar. It has no engine or path: its axle rolls toward the hitch, so it cuts
 * corners and straightens out as a real one does. Backing up, the driver is taken to keep it in line.
 */
export abstract class Trailer extends Vehicle {
    readonly category = "trailer" as const;
    override readonly topSpeed: number = 11;
    override readonly turnSpeed: number = 2.5;
    override readonly width: number = 2.6;
    override readonly length: number = 5.2;
    override readonly height: number = 2.3;
    override readonly color: [number, number, number] = [0.6, 0.14, 0.09];
    override readonly fuelCapacity: number = 0;
    override readonly fuelPerKm: number = 0;

    /** where its drawbar eye sits, in the vehicle's frame */
    readonly drawbar: Vec3 = [0, 0.49, 3.85];
    /** z of the middle of its axles, which it turns about */
    readonly axle: number = -0.925;
    /** kg empty */
    readonly mass: number = 3500;
    /** most cargo it carries, kg */
    readonly cargoCapacity: number = 10000;
    /** the space grain fills */
    readonly space: BedSpace = { bottom: 2.16, top: 2.4, height: 1.1, from: 0.05, to: 4.85, floor: 0.07 };
    /** what it carries, and how far it is tipped */
    readonly bed: TippingBed = new TippingBed(() => this.space, () => this.cargoCapacity);

    tractor: Tractor | null = null;

    /** kg with a full load */
    get grossMass(): number {
        return this.mass + this.cargoCapacity;
    }

    /** Stand straight behind the tractor. */
    lineUp(): void {
        if (!this.tractor) return;
        this.heading = this.shownHeading = this.tractor.shownHeading;
        this.hang();
    }

    /** Put the drawbar eye on the tractor's pin, at the present heading. */
    private hang(): void {
        const [hx, hz] = this.tractor!.toWorld(this.tractor!.hitch[0], this.tractor!.hitch[2]);
        const reach = this.drawbar[2];
        this.position = [hx - Math.sin(this.heading) * reach, hz - Math.cos(this.heading) * reach];
    }

    /** Roll after the tractor, to where its pin is now. */
    follow(): void {
        const tractor = this.tractor;
        if (!tractor) return;
        const [hx, hz] = tractor.toWorld(tractor.hitch[0], tractor.hitch[2]);
        const [sin, cos] = [Math.sin(this.heading), Math.cos(this.heading)];
        const ax = this.position[0] + sin * this.axle;
        const az = this.position[1] + cos * this.axle;
        const reach = this.drawbar[2] - this.axle;
        const pulled = (hx - ax) * sin + (hz - az) * cos - reach;
        if (Math.hypot(hx - ax - sin * reach, hz - az - cos * reach) > 1e-9) {
            const off = angleDelta(tractor.shownHeading, this.heading);
            const swung =
                pulled < 0 && tractor.path[tractor.target]?.reverse
                    ? off * Math.exp(pulled / REVERSE_ALIGN)
                    : angleDelta(tractor.shownHeading, Math.atan2(hx - ax, hz - az));
            this.heading = tractor.shownHeading + Math.max(-MAX_HITCH_ANGLE, Math.min(MAX_HITCH_ANGLE, swung));
            this.shownHeading = this.heading;
            this.odometer += pulled;
        }
        this.hang();
    }

    protected override tick(step: number): void {
        super.tick(step);
        this.bed.tick(step);
    }

    protected override nodeMotion(node: RigNode): Quat | null {
        return this.bed.nodeMotion(node.name) ?? super.nodeMotion(node);
    }

    /** On its wheels at the back and on the tractor's pin at the front. */
    override groundPose(world: World): Pose {
        if (!this.tractor) return super.groundPose(world);
        const pin = compose(this.tractor.groundPose(world), { translation: this.tractor.hitch, rotation: IDENTITY, scale: 1 });
        const half = this.width * 0.4;
        const left = standingHeight(world, ...this.toWorld(half, this.axle));
        const right = standingHeight(world, ...this.toWorld(-half, this.axle));
        const wheels = (left + right) / 2;
        const slope = (pin.translation[1] - this.drawbar[1] - wheels) / (this.drawbar[2] - this.axle);
        const rotation = multiply(
            axisAngle([0, 1, 0], this.shownHeading),
            multiply(axisAngle([1, 0, 0], -Math.atan(slope)), axisAngle([0, 0, 1], Math.atan2(left - right, 2 * half))),
        );
        return { translation: [this.position[0], wheels - slope * this.axle, this.position[1]], rotation, scale: 1 };
    }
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
    /** the space grain fills */
    readonly space: BedSpace = { bottom: 2.37, top: 2.37, height: 1.4, from: 0.02, to: 5.1, floor: 0.13 };
    /** what it carries, and how far it is tipped */
    readonly bed: TippingBed = new TippingBed(() => this.space, () => this.cargoCapacity);

    protected override tick(step: number): void {
        super.tick(step);
        this.bed.tick(step);
    }

    protected override nodeMotion(node: RigNode): Quat | null {
        return this.bed.nodeMotion(node.name) ?? super.nodeMotion(node);
    }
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
