import type { World } from "@dylanebert/shallot";
import type { Crop } from "../fields/crop-types";
import type { Point2 } from "../fields/geometry";
import { type BedSpace, TippingBed } from "./bed";
import { angleDelta, axisAngle, compose, IDENTITY, multiply, type Pose, type Quat, type Vec3 } from "./rig";
import { type RigNode, standingHeight, Vehicle, type VehiclePart } from "./vehicle";

/**
 * Category base classes: one per kind of vehicle, each setting the standard values for its kind on top of
 * `Vehicle`'s. A concrete model (see `./models`) extends one of these and overrides what differs.
 */

/** Takes an implement along: a tractor one it pulls, a combine the header on its front. */
export abstract class Carrier extends Vehicle {
    /** where an implement goes on, in the vehicle's frame */
    abstract readonly hitch: Vec3;

    /** what is coupled to it, which follows wherever it drives */
    implement: Implement | null = null;

    /** Whether it can take something along. */
    abstract canTow(implement: Implement): boolean;

    /** Whether it stands still with nothing of its own moving, so that something can be put on or taken off. */
    get settled(): boolean {
        return !this.moving;
    }

    /** Couple something, lined up with it. Returns false if something is on already or it is too much for it. */
    couple(implement: Implement): boolean {
        if (this.implement || !this.canTow(implement)) return false;
        this.implement = implement;
        implement.tractor = this;
        implement.lineUp();
        return true;
    }

    /** Leave what it tows standing where it is. */
    uncouple(): void {
        if (this.implement) this.implement.tractor = null;
        this.implement = null;
    }

    override get towed(): number {
        return this.implement ? this.towedWith(this.implement) : 0;
    }

    /** Meters something would reach out behind it. */
    towedWith(implement: Implement): number {
        return this.reachTo(implement) + implement.length / 2 - this.length / 2;
    }

    /** Meters from its own middle back to the middle of what it takes along; less than 0 for something in front. */
    reachTo(implement: Implement): number {
        return implement.drawbar[2] - this.hitch[2];
    }

    override place(at: Point2, heading = 0): this {
        super.place(at, heading);
        this.implement?.lineUp();
        return this;
    }

    override drive(path: Parameters<Vehicle["drive"]>[0]): void {
        const before = this.shownHeading;
        super.drive(path);
        // Setting off from a stand turns the vehicle on the spot: let the body swing round instead of the
        // drawbar jumping sideways.
        if (this.implement) this.shownHeading = before;
    }

    override advance(dt: number): number {
        const moved = super.advance(dt);
        // The last sub-step moved the vehicle after its tick: close the gap.
        this.implement?.follow();
        return moved;
    }

    protected override tick(step: number): void {
        super.tick(step);
        this.implement?.follow();
    }

    override sync(world: World, root?: Pose): void {
        super.sync(world, root);
        this.implement?.sync(world);
    }
}

/** Radians a combine raises its feeder, and the header on it, to drive. */
const FEEDER_LIFT = 0.2;

/** Cuts and threshes a crop as it drives over it, collecting grain in its tank. */
export abstract class Harvester extends Carrier {
    readonly category = "harvester" as const;
    override readonly topSpeed: number = 10;
    override readonly workingSpeed: number = 8;
    override readonly acceleration: number = 1.6;
    override readonly turnSpeed: number = 2.5;
    override readonly width: number = 3.5;
    override readonly length: number = 8;
    override readonly height: number = 3.6;
    override readonly color: [number, number, number] = [0.62, 0.08, 0.05];
    override readonly fuelCapacity: number = 750;
    override readonly fuelPerKm: number = 6;
    override readonly engineSound: string | null = "sounds/combine.mp3";
    /** combines steer with their rear wheels */
    override readonly steering: "front" | "rear" = "rear";

    /** meters cut in one pass by a header that is part of the combine */
    readonly harvestWidth: number = 6;
    /** widest header it takes, meters cut, if its headers come off; 0 when its own header stays on */
    readonly maxHeaderWidth: number = 0;
    /** where a header hooks on: the front of the feeder, let down */
    readonly hitch: Vec3 = [0, 0.65, 4.45];
    /** the axle the feeder is raised about */
    readonly feederHinge: Vec3 = [0, 1.55, 2.35];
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
    /** the feeder between the body and a header that comes off */
    readonly feederNode: string = "Feeder";
    /** radians per second the reel and the header auger turn while cutting */
    readonly reelSpeed: number = 3;
    readonly headerAugerSpeed: number = 9;

    /** liters of grain in the tank, and of which crop */
    grain = 0;
    crop: Crop = "wheat";
    /** set while emptying the tank: the unloading auger swings out to the left */
    unloading = false;
    /** 0 folded along the body, 1 swung out */
    augerOut = 0;
    reelAngle = 0;
    headerAugerAngle = 0;
    /** how far the feeder is raised, 0 to 1: up on the way, down to cut and at a stand */
    lift = 0;

    /** Whether it needs a header from its bay before it can cut. */
    get detachable(): boolean {
        return this.maxHeaderWidth > 0;
    }

    /** The header that is on, if they come off. */
    get header(): Header | null {
        return this.implement instanceof Header ? this.implement : null;
    }

    /** Meters it cuts in one pass as it is now: nothing without a header. */
    get cutWidth(): number {
        return this.detachable ? (this.header?.cuttingWidth ?? 0) : this.harvestWidth;
    }

    canTow(implement: Implement): boolean {
        return implement instanceof Header && implement.cuttingWidth <= this.maxHeaderWidth;
    }

    /** A header hangs on its front, so nothing is behind it. */
    override towedWith(): number {
        return 0;
    }

    override get settled(): boolean {
        return !this.moving && this.lift === 0;
    }

    /** Where a header that is on sits, in the vehicle's frame, with the feeder as high as it is now. */
    headerPose(header: Header): Pose {
        const [hinge, hook, eye] = [this.feederHinge, this.hitch, header.drawbar];
        const raised: Pose = { translation: hinge, rotation: axisAngle([1, 0, 0], -FEEDER_LIFT * this.lift), scale: 1 };
        return compose(raised, { translation: [0, hook[1] - eye[1] - hinge[1], hook[2] - eye[2] - hinge[2]], rotation: IDENTITY, scale: 1 });
    }

    override place(at: Point2, heading = 0): this {
        this.unloading = false;
        this.augerOut = 0;
        this.lift = 0;
        return super.place(at, heading);
    }

    protected override tick(step: number): void {
        super.tick(step);
        // The header spins up and down over about a second.
        const spin = Math.min(1, Math.max(0, this.headerSpin + (this.working && !this.holding ? step : -step)));
        this.headerSpin = spin;
        this.reelAngle += this.reelSpeed * spin * step;
        this.headerAugerAngle += this.headerAugerSpeed * spin * step;
        this.header?.turn(this.reelSpeed * spin * step, this.headerAugerSpeed * spin * step);
        const raised = this.detachable && this.moving && !this.working ? 1 : 0;
        this.lift += Math.max(-step / 1.5, Math.min(step / 1.5, raised - this.lift));
        const target = this.unloading ? 1 : 0;
        this.augerOut += Math.max(-step / 3, Math.min(step / 3, target - this.augerOut));
    }
    private headerSpin = 0;

    protected override nodeMotion(node: RigNode): Quat | null {
        // The reel's top runs forward, sweeping the crop back onto the cutter bar.
        if (node.name === this.reelNode) return axisAngle([1, 0, 0], this.reelAngle);
        if (node.name === this.headerAugerNode) return axisAngle([1, 0, 0], -this.headerAugerAngle);
        if (node.name === this.feederNode) return axisAngle([1, 0, 0], -FEEDER_LIFT * this.lift);
        // Folded, it points back along the body; swung out, to the left (+x).
        if (node.name === this.unloadingAugerNode) return axisAngle([0, 1, 0], (-Math.PI / 2) * this.augerOut);
        return super.nodeMotion(node);
    }

    /** The body, plus the header across the front at harvest width if it stays on. */
    override parts(): VehiclePart[] {
        if (this.detachable) return super.parts();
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

    /** Meters along the ground, about its middle, that it needs to cut up to its knife. */
    get reach(): number {
        const { header } = this;
        return header ? 2 * (header.length / 2 - this.reachTo(header)) : this.length + 1.2;
    }
}

/** Pulls and powers implements: ploughs, seed drills, trailers. */
export abstract class Tractor extends Carrier {
    readonly category = "tractor" as const;
    override readonly topSpeed: number = 14;
    override readonly workingSpeed: number = 6;
    override readonly acceleration: number = 2;
    override readonly turnSpeed: number = 2.5;
    override readonly width: number = 2.5;
    override readonly length: number = 4.8;
    override readonly height: number = 3;
    override readonly color: [number, number, number] = [0.12, 0.42, 0.16];
    override readonly fuelCapacity: number = 400;
    override readonly fuelPerKm: number = 3;
    override readonly engineSound: string | null = "sounds/tractor.mp3";

    /** engine power, horsepower */
    readonly power: number = 180;
    /** heaviest load it can tow, kg */
    readonly towCapacity: number = 14000;
    /** widest implement it can pull, meters */
    readonly maxImplementWidth: number = 6;
    /** the drawbar pin, in the vehicle's frame */
    readonly hitch: Vec3 = [0, 0.49, -2.17];

    /** Whether it is strong enough for something. A header is no load: only a combine takes one. */
    canTow(implement: Implement): boolean {
        return !(implement instanceof Header) && implement.grossMass <= this.towCapacity && implement.span <= this.maxImplementWidth;
    }

    /** It works the soil no faster than its tool can. */
    override cruise(i: number): number {
        const speed = super.cruise(i);
        return this.path[i]?.working && this.implement instanceof Tillage ? Math.min(speed, this.implement.workingSpeed) : speed;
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
export abstract class Implement extends Vehicle {
    override readonly topSpeed: number = 14;
    override readonly turnSpeed: number = 2.5;
    override readonly fuelCapacity: number = 0;
    override readonly fuelPerKm: number = 0;

    /** where its drawbar eye sits, in the vehicle's frame */
    abstract readonly drawbar: Vec3;
    /** z of the middle of its axles, which it turns about */
    abstract readonly axle: number;
    /** kg empty */
    abstract readonly mass: number;

    /** what takes it along */
    tractor: Carrier | null = null;

    /** Whether it is kept with its front to the back of its bay, so that a combine drives up to it. */
    get noseIn(): boolean {
        return false;
    }

    /** kg fully loaded */
    get grossMass(): number {
        return this.mass;
    }

    /** meters across at work, which a tractor has to be big enough for */
    get span(): number {
        return this.width;
    }

    /** Stand straight behind the tractor. */
    lineUp(): void {
        if (!this.tractor) return;
        this.heading = this.shownHeading = this.tractor.shownHeading;
        this.hang();
    }

    /** Put the drawbar eye on the tractor's pin, at the present heading. */
    protected hang(): void {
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

/** Carries grain behind a tractor. */
export abstract class Trailer extends Implement {
    readonly category = "trailer" as const;
    override readonly width: number = 2.6;
    override readonly length: number = 5.2;
    override readonly height: number = 2.3;
    override readonly color: [number, number, number] = [0.6, 0.14, 0.09];

    readonly drawbar: Vec3 = [0, 0.49, 3.85];
    readonly axle: number = -0.925;
    readonly mass: number = 3500;
    /** most cargo it carries, kg */
    readonly cargoCapacity: number = 10000;
    /** the space grain fills */
    readonly space: BedSpace = { bottom: 2.16, top: 2.4, height: 1.1, from: 0.05, to: 4.85, floor: 0.07 };
    /** what it carries, and how far it is tipped */
    readonly bed: TippingBed = new TippingBed(() => this.space, () => this.cargoCapacity);

    override get grossMass(): number {
        return this.mass + this.cargoCapacity;
    }

    protected override tick(step: number): void {
        super.tick(step);
        this.bed.tick(step);
    }

    protected override nodeMotion(node: RigNode): Quat | null {
        return this.bed.nodeMotion(node.name) ?? super.nodeMotion(node);
    }
}

/** Sows a crop in rows as a tractor pulls it over a field. */
export abstract class Drill extends Implement {
    readonly category = "drill" as const;
    override readonly width: number = 6;
    override readonly length: number = 2.4;
    override readonly height: number = 1.9;
    override readonly color: [number, number, number] = [0.72, 0.12, 0.08];

    readonly drawbar: Vec3 = [0, 0.49, 2.6];
    readonly axle: number = -0.35;
    readonly mass: number = 2800;
    /** meters sown in one pass */
    readonly sowingWidth: number = 6;

    /** The seed box over a frame with its wheels, the row of coulters behind, and the drawbar. */
    override parts(): VehiclePart[] {
        const w = this.sowingWidth;
        const steel: VehiclePart["color"] = [0.3, 0.32, 0.34];
        const rubber: VehiclePart["color"] = [0.06, 0.06, 0.06];
        const parts: VehiclePart[] = [
            { offset: [0, 1.4, 0.1], size: [w - 0.3, 0.7, 0.8], color: this.color },
            { offset: [0, 0.98, 0.1], size: [w - 0.5, 0.2, 0.45], color: this.color },
            { offset: [0, 1.79, 0.1], size: [w - 0.2, 0.08, 0.95], color: [0.85, 0.83, 0.78] },
            { offset: [0, 0.75, 0.25], size: [w - 0.1, 0.14, 0.14], color: steel },
            { offset: [0, 0.62, -0.75], size: [w - 0.1, 0.12, 0.12], color: steel },
            { offset: [0, 0.49, 1.5], size: [0.16, 0.14, 2.2], color: steel },
            { offset: [0.75, 0.6, 0.85], size: [0.1, 0.1, 1.2], color: steel },
            { offset: [-0.75, 0.6, 0.85], size: [0.1, 0.1, 1.2], color: steel },
        ];
        for (const side of [-1, 1]) {
            parts.push({ offset: [side * (w / 2 - 0.1), 0.45, -0.35], size: [0.26, 0.9, 0.55], color: rubber });
            parts.push({ offset: [side * (w / 2 - 0.1), 0.45, -0.35], size: [0.24, 0.55, 0.9], color: rubber });
            parts.push({ offset: [side * (w / 2 - 0.55), 0.75, -0.25], size: [0.1, 0.12, 1.1], color: steel });
        }
        // A coulter every 40 cm, with the tube its seed runs down.
        for (let x = -w / 2 + 0.5; x < w / 2 - 0.4; x += 0.4) {
            parts.push({ offset: [x, 0.24, -0.75], size: [0.05, 0.42, 0.34], color: steel });
            parts.push({ offset: [x, 0.75, -0.35], size: [0.05, 0.4, 0.05], color: rubber });
        }
        return parts;
    }
}

/** The front of a combine that cuts the crop, where it comes off: kept in a bay of its own, and hooked onto the feeder to harvest. */
export abstract class Header extends Implement {
    readonly category = "header" as const;
    override readonly width: number = 9.5;
    override readonly length: number = 3.7;
    override readonly height: number = 1.7;
    override readonly color: [number, number, number] = [0.85, 0.72, 0.12];

    /** the frame at its back that the feeder hooks into */
    readonly drawbar: Vec3 = [0, 0.65, -1.2];
    readonly axle: number = 0;
    readonly mass: number = 3000;
    /** meters cut in one pass */
    readonly cuttingWidth: number = 9;

    /** Model nodes that turn while cutting. */
    readonly reelNode: string = "Reel";
    readonly augerNode: string = "Header_Auger";
    private reelAngle = 0;
    private augerAngle = 0;

    override get noseIn(): boolean {
        return true;
    }

    /** Turn the reel and the auger, driven by the combine. */
    turn(reel: number, auger: number): void {
        this.reelAngle += reel;
        this.augerAngle += auger;
    }

    protected override nodeMotion(node: RigNode): Quat | null {
        if (node.name === this.reelNode) return axisAngle([1, 0, 0], this.reelAngle);
        if (node.name === this.augerNode) return axisAngle([1, 0, 0], -this.augerAngle);
        return super.nodeMotion(node);
    }

    /** It is fixed to the feeder, so it turns as the combine does. */
    override follow(): void {
        this.lineUp();
    }

    override groundPose(world: World): Pose {
        const combine = this.tractor;
        return combine instanceof Harvester ? compose(combine.groundPose(world), combine.headerPose(this)) : super.groundPose(world);
    }

    /** The table with its back wall and the reel over it. */
    override parts(): VehiclePart[] {
        return [
            { offset: [0, 0.65, -0.95], size: [this.width, 1.1, 0.3], color: this.color },
            { offset: [0, 0.2, 0.15], size: [this.width, 0.25, 2], color: [0.2, 0.21, 0.23] },
            { offset: [0, 1.1, 0.5], size: [this.cuttingWidth, 0.9, 0.9], color: this.color },
        ];
    }
}

/** How high a mounted implement is carried, meters, and how long the tractor's arms take to lift it, seconds. */
const LINKAGE_LIFT = 0.3;
const LINKAGE_TIME = 2;
/** Seconds wings take to open or fold. */
const FOLD_TIME = 5;

/** The kinds of soil tool. */
export type TillageCategory = "plough" | "cultivator" | "disc-harrow" | "seedbed";

/** Share the next crop's yield gains from a field worked with each; a seedbed adds its share to that of what went before. */
export const TILLAGE_GAIN: Record<TillageCategory, number> = { plough: 0.1, cultivator: 0.05, "disc-harrow": 0.03, seedbed: 0.05 };

/**
 * Works the soil (see `src/fields/tillage.ts`). Its sizes are those it has folded for the road; `workingWidth` is
 * how wide it is with its wings `open`. A small one is `mounted`: it has no wheels to run on, so it hangs rigidly on
 * the tractor's arms, which lift it off the ground except where it works.
 */
export abstract class Tillage extends Implement {
    abstract override readonly category: TillageCategory;
    override readonly workingSpeed: number = 6;
    override readonly width: number = 3.6;
    override readonly length: number = 4;
    override readonly height: number = 1.6;

    readonly drawbar: Vec3 = [0, 0.49, 1.65];
    readonly axle: number = 0;
    /** meters worked in one pass */
    abstract readonly workingWidth: number;
    /** how many bodies, tines or discs do the work */
    abstract readonly tools: number;
    readonly mounted: boolean = false;
    /** how far up the tractor's arms have it, 0..1 */
    private lift = 0;
    /** whether its wings are to be open, and how far they are, 0..1 */
    open = false;
    private opened = 0;

    /** Whether it has wings that open for work. */
    get folds(): boolean {
        return this.workingWidth > this.width;
    }

    /** Whether its wings are where they are to be. */
    get ready(): boolean {
        return !this.folds || this.opened === (this.open ? 1 : 0);
    }

    override get span(): number {
        return Math.max(this.width, this.workingWidth);
    }

    override follow(): void {
        if (this.mounted) this.lineUp();
        else super.follow();
    }

    protected override tick(step: number): void {
        super.tick(step);
        const raise = this.tractor?.working ? -step : step;
        this.lift = this.tractor ? Math.max(0, Math.min(1, this.lift + raise / LINKAGE_TIME)) : 0;
        this.opened = Math.max(0, Math.min(1, this.opened + (this.open ? step : -step) / FOLD_TIME));
    }

    /** Wings stand up beside the body and open outward; outer ones hang down inside them, and open to carry on in line. */
    protected override nodeMotion(node: RigNode): Quat | null {
        const wing = /^Wing_([LR])(_Outer)?$/.exec(node.name);
        if (!wing) return super.nodeMotion(node);
        const share = this.opened * this.opened * (3 - 2 * this.opened);
        return axisAngle([0, 0, 1], (wing[1] === "L" ? -1 : 1) * (wing[2] ? Math.PI : Math.PI / 2) * share);
    }

    override groundPose(world: World): Pose {
        if (!this.mounted || !this.tractor) return super.groundPose(world);
        const { hitch } = this.tractor;
        const up = hitch[1] - this.drawbar[1] + LINKAGE_LIFT * this.lift;
        return compose(this.tractor.groundPose(world), { translation: [0, up, hitch[2] - this.drawbar[2]], rotation: IDENTITY, scale: 1 });
    }
}

/** Turns the soil over. The bodies come in pairs, one of each in the ground, so that it can plough back beside its last furrow. */
export abstract class Plough extends Tillage {
    readonly category = "plough" as const;
    override readonly workingSpeed: number = 4;

    /** Its bodies are all in one frame. */
    override get folds(): boolean {
        return false;
    }

    override readonly color: [number, number, number] = [0.72, 0.13, 0.11];
}

/** Loosens stubble with rows of stiff tines, and firms it again with a roller. */
export abstract class Cultivator extends Tillage {
    readonly category = "cultivator" as const;
    override readonly color: [number, number, number] = [0.77, 0.23, 0.1];
}

/** Cuts and mixes the top of the soil with two rows of discs. */
export abstract class DiscHarrow extends Tillage {
    readonly category = "disc-harrow" as const;
    override readonly color: [number, number, number] = [0.72, 0.13, 0.11];
}

/** Levels and crumbles ploughed ground for sowing, with many light spring tines. */
export abstract class SeedbedCultivator extends Tillage {
    readonly category = "seedbed" as const;
    override readonly color: [number, number, number] = [0.72, 0.13, 0.11];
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
