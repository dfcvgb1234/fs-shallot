import type { World } from "@dylanebert/shallot";
import { type BaleGood, type BaleKind, type BaleSize, BALE_SIZES, type Deck, deckCapacity, deckSlot, isBaleGood } from "../bales/stack";
import type { Grain } from "../fields/crop-types";
import type { Point2 } from "../fields/geometry";
import { GOODS } from "../goods";
import { type BedSpace, TippingBed } from "./bed";
import { Hold } from "./hold";
import { angleDelta, axisAngle, between, compose, IDENTITY, multiply, type Pose, type Quat, type Vec3 } from "./rig";
import { type RigNode, standingHeight, Vehicle, type VehiclePart } from "./vehicle";

/**
 * Category base classes: one per kind of vehicle, each setting the standard values for its kind on top of
 * `Vehicle`'s. A concrete model (see `./models`) extends one of these and overrides what differs.
 */

/** Takes an implement along: a tractor one it pulls, a combine the header on its front or the wagon that is on behind it. */
export abstract class Carrier extends Vehicle {
    /** where an implement goes on, in the vehicle's frame */
    abstract readonly hitch: Vec3;

    /** Where a given implement goes on, for what has more places than one. */
    hitchFor(_implement: Implement): Vec3 {
        return this.hitch;
    }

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
        return implement.drawbar[2] - this.hitchFor(implement)[2];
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
    /** the pin at its back that its header's wagon goes on */
    readonly pin: Vec3 = [0, 0.55, -4.95];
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
    crop: Grain = "wheat";
    /** the contract it was cut for (see ../contracts/state), or 0 when it is the farm's */
    contract = 0;
    /** set while emptying the tank: the unloading auger swings out to the left */
    unloading = false;
    /** 0 folded along the body, 1 swung out */
    augerOut = 0;
    reelAngle = 0;
    headerAugerAngle = 0;
    /** how far the feeder is raised, 0 to 1: up on the way, down to cut and at a stand */
    lift = 0;
    /** set at the header's wagon: the feeder stays up at a stand too */
    feederUp = false;

    /** Whether its header comes off, for it to drive with that on a wagon behind it. */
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
        const header = implement instanceof HeaderWagon ? implement.header : implement;
        return header instanceof Header && header.cuttingWidth <= this.maxHeaderWidth;
    }

    /** A header goes on its front, and the wagon behind it. */
    override hitchFor(implement: Implement): Vec3 {
        return implement instanceof HeaderWagon ? this.pin : this.hitch;
    }

    /** Nothing of a header on its front is behind it. */
    override towedWith(implement: Implement): number {
        return implement instanceof HeaderWagon ? super.towedWith(implement) : 0;
    }

    override get settled(): boolean {
        return !this.moving && this.lift === (this.feederUp ? 1 : 0) && (this.header?.handedOver ?? true);
    }

    /** What it leaves behind of a header goes onto that one's wagon. */
    override uncouple(): void {
        const { header } = this;
        super.uncouple();
        header?.board();
    }

    /** Meters from its own middle ahead to that of a header on the raised feeder. */
    reachUp(header: Header): number {
        return this.headerPose(header, 1).translation[2];
    }

    /** Where a header that is on sits, in the vehicle's frame, with the feeder as high as it is now or as asked. */
    headerPose(header: Header, lift = this.lift): Pose {
        const [hinge, hook, eye] = [this.feederHinge, this.hitch, header.drawbar];
        const raised: Pose = { translation: hinge, rotation: axisAngle([1, 0, 0], -FEEDER_LIFT * lift), scale: 1 };
        return compose(raised, { translation: [0, hook[1] - eye[1] - hinge[1], hook[2] - eye[2] - hinge[2]], rotation: IDENTITY, scale: 1 });
    }

    override place(at: Point2, heading = 0): this {
        this.unloading = false;
        this.augerOut = 0;
        this.lift = 0;
        this.feederUp = false;
        return super.place(at, heading);
    }

    protected override tick(step: number): void {
        super.tick(step);
        // The header spins up and down over about a second.
        const spin = Math.min(1, Math.max(0, this.headerSpin + (this.working && !this.heldUp ? step : -step)));
        this.headerSpin = spin;
        this.reelAngle += this.reelSpeed * spin * step;
        this.headerAugerAngle += this.headerAugerSpeed * spin * step;
        this.header?.turn(this.reelSpeed * spin * step, this.headerAugerSpeed * spin * step);
        const raised = this.detachable && (this.feederUp || (this.moving && !this.working)) ? 1 : 0;
        this.lift += Math.max(-step / 1.5, Math.min(step / 1.5, raised - this.lift));
        const target = this.unloading ? 1 : 0;
        this.augerOut += Math.max(-step / 3, Math.min(step / 3, target - this.augerOut));
    }
    private headerSpin = 0;

    override nodeMotion(node: RigNode): Quat | null {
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
        return this.reachWith(this.header);
    }

    /** What `reach` is with a header on, or none. */
    reachWith(header: Header | null): number {
        return header ? 2 * (header.length / 2 - this.reachTo(header)) : this.length + 1.2;
    }
}

/** What drives off by itself to fetch something in tow, and brings it back: a tractor, or a truck without a bed. */
export abstract class Puller extends Carrier {
    /** heaviest load it can tow, kg */
    abstract readonly towCapacity: number;
}

/** Pulls and powers implements: ploughs, seed drills, trailers. */
export abstract class Tractor extends Puller {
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

    /** Whether it is strong enough for something. A header is no load, nor is its wagon: only a combine takes those. */
    canTow(implement: Implement): boolean {
        return implement.coupling === "drawbar" && !(implement instanceof Header || implement instanceof HeaderWagon) && implement.grossMass <= this.towCapacity && implement.span <= this.maxImplementWidth && implement.powerNeeded <= this.power;
    }

    /** It works no faster than its implement can. */
    override cruise(i: number): number {
        const speed = super.cruise(i);
        const tool = this.implement;
        return this.path[i]?.working && (tool instanceof Tillage || tool instanceof CropCare || tool instanceof WaterTanker || tool instanceof Baler || tool instanceof Mower) ? Math.min(speed, tool.workingSpeed) : speed;
    }
}

/** A truck with a plate over its rear axles for the front of a semi-trailer to rest on. It carries nothing by itself. */
export abstract class SemiTruck extends Puller {
    readonly category = "truck" as const;
    override readonly topSpeed: number = 22;
    override readonly workingSpeed: number = 4;
    override readonly acceleration: number = 1.2;
    override readonly turnSpeed: number = 3;
    override readonly width: number = 2.5;
    override readonly fuelCapacity: number = 500;

    /** engine power, horsepower */
    abstract readonly power: number;

    canTow(implement: Implement): boolean {
        return implement.coupling === "plate" && implement.grossMass <= this.towCapacity;
    }
}

/** Meters the legs a semi-trailer stands on are raised for the road. */
const LEG_LIFT = 0.4;

/** How high a mounted implement is carried, meters, and how long the tractor's arms take to lift it, seconds. */
const LINKAGE_LIFT = 0.3;
const LINKAGE_TIME = 2;

/** How far a trailer can swing from the tractor's line, radians, before its drawbar meets the wheels. */
const MAX_HITCH_ANGLE = 1.25;
/** Meters of reversing over which a trailer comes into line behind its tractor. */
const REVERSE_ALIGN = 4;

/**
 * Rides behind a tractor on its drawbar. It has no engine or path: its axle rolls toward the hitch, so it cuts
 * corners and straightens out as a real one does. Backing up, the driver is taken to keep it in line. A `mounted`
 * one has no wheels to run on: it hangs rigidly on the tractor's arms, which lift it off the ground.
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
    readonly mounted: boolean = false;
    /** what it is towed by: a tractor's drawbar, or the plate of a semi-truck */
    readonly coupling: "drawbar" | "plate" = "drawbar";
    /** horsepower the tractor has to have to drive it, for one that takes power from it */
    readonly powerNeeded: number = 0;

    /** what takes it along */
    tractor: Carrier | null = null;
    /** how far up it is raised to be moved, 0..1 */
    protected lift = 0;

    /** kg fully loaded */
    get grossMass(): number {
        return this.mass;
    }

    /** meters across at work, which a tractor has to be big enough for */
    get span(): number {
        return this.width;
    }

    /** Whether it is to be raised off the ground now. */
    protected get carried(): boolean {
        return this.tractor !== null;
    }

    /** How far below the height its wheels have it at on the road it is let down, meters. */
    protected get sunk(): number {
        return 0;
    }

    protected override tick(step: number): void {
        super.tick(step);
        this.lift = !this.tractor ? 0 : this.carried ? Math.min(1, this.lift + step / LINKAGE_TIME) : Math.max(0, this.lift - step / LINKAGE_TIME);
    }

    /** Stand straight behind the tractor. */
    lineUp(): void {
        if (!this.tractor) return;
        this.heading = this.shownHeading = this.tractor.shownHeading;
        this.hang();
    }

    /** Put the drawbar eye on the tractor's pin, at the present heading. */
    protected hang(): void {
        const hitch = this.tractor!.hitchFor(this);
        const [hx, hz] = this.tractor!.toWorld(hitch[0], hitch[2]);
        const reach = this.drawbar[2];
        this.position = [hx - Math.sin(this.heading) * reach, hz - Math.cos(this.heading) * reach];
    }

    /** Roll after the tractor, to where its pin is now. */
    follow(): void {
        const tractor = this.tractor;
        if (!tractor) return;
        if (this.mounted) return this.lineUp();
        const hitch = tractor.hitchFor(this);
        const [hx, hz] = tractor.toWorld(hitch[0], hitch[2]);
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

    /** The legs a semi-trailer stands on (the `Legs` node) go up once something has it in tow. */
    override nodeShift(node: RigNode): Vec3 | null {
        return node.name === "Legs" ? [0, LEG_LIFT * this.lift, 0] : super.nodeShift(node);
    }

    /** On its wheels at the back and on the tractor's pin at the front, or on the tractor's arms. */
    override groundPose(world: World): Pose {
        if (!this.tractor) return super.groundPose(world);
        if (this.mounted) {
            const hitch = this.tractor.hitchFor(this);
            const up = hitch[1] - this.drawbar[1] + LINKAGE_LIFT * this.lift;
            return compose(this.tractor.groundPose(world), { translation: [0, up, hitch[2] - this.drawbar[2]], rotation: IDENTITY, scale: 1 });
        }
        const pin = compose(this.tractor.groundPose(world), { translation: this.tractor.hitchFor(this), rotation: IDENTITY, scale: 1 });
        const half = this.width * 0.4;
        const left = standingHeight(world, ...this.toWorld(half, this.axle));
        const right = standingHeight(world, ...this.toWorld(-half, this.axle));
        const wheels = (left + right) / 2 - this.sunk;
        const slope = (pin.translation[1] - this.drawbar[1] - wheels) / (this.drawbar[2] - this.axle);
        const rotation = multiply(
            axisAngle([0, 1, 0], this.shownHeading),
            multiply(axisAngle([1, 0, 0], -Math.atan(slope)), axisAngle([0, 0, 1], Math.atan2(left - right, 2 * half))),
        );
        return { translation: [this.position[0], wheels - slope * this.axle, this.position[1]], rotation, scale: 1 };
    }
}

/** Carries grain, behind a tractor or a semi-truck. */
export abstract class Trailer extends Implement {
    readonly category: "trailer" | "semi-trailer" = "trailer";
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

    override nodeMotion(node: RigNode): Quat | null {
        return this.bed.nodeMotion(node.name) ?? super.nodeMotion(node);
    }
}

/** Seconds a field tool takes to unfold its wings or fold them up. */
const FOLD_TIME = 8;

/** How far a tool is open a moment later. */
const foldStep = (open: number, unfold: boolean, step: number) => open + Math.max(-step / FOLD_TIME, Math.min(step / FOLD_TIME, (unfold ? 1 : 0) - open));

/**
 * Works a field behind a tractor: let down in the lanes, and raised to turn and on the road. A model that folds has
 * `Wing_L` and `Wing_R` nodes, drawn upright and hinged at the bottom, and may have `Wing_L_Outer` and
 * `Wing_R_Outer` on them, folded back on their inside.
 */
export abstract class FieldTool extends Implement {
    /** meters worked in one pass */
    abstract readonly toolWidth: number;
    /** whether it has wings to unfold */
    abstract readonly folds: boolean;

    /** set by the job: whether its wings are to be out */
    unfold = false;
    /** 0 folded for the road, 1 as wide as it works */
    open = 0;

    /** z of what works the ground, in the vehicle's frame */
    get toolAt(): number {
        return 0;
    }

    override get span(): number {
        return Math.max(this.width, this.toolWidth);
    }

    /** Whether its wings are where they are to be, so that it can be driven. */
    get ready(): boolean {
        return !this.folds || this.open === (this.unfold ? 1 : 0);
    }

    /** It is down in the lanes alone, and raised to turn between them. */
    protected override get carried(): boolean {
        return this.tractor !== null && !this.tractor.working;
    }

    override place(at: Point2, heading = 0): this {
        this.unfold = false;
        this.open = 0;
        return super.place(at, heading);
    }

    protected override tick(step: number): void {
        super.tick(step);
        this.open = foldStep(this.open, this.unfold, step);
    }

    /** The inner wings swing down first, then the outer ones over the top of them. */
    override nodeMotion(node: RigNode): Quat | null {
        const wing = /^Wing_([LR])(_Outer)?$/.exec(node.name);
        if (!wing) return super.nodeMotion(node);
        const side = wing[1] === "L" ? -1 : 1;
        const [from, to, turn] = wing[2] ? [0.4, 1, Math.PI] : [0, 0.6, Math.PI / 2];
        return axisAngle([0, 0, 1], side * turn * unfolded(this.open, from, to));
    }
}

/** Sows a crop in rows as a tractor pulls it over a field. Its sizes are those it has folded for the road; `sowingWidth` is how wide it opens. */
export abstract class Drill extends FieldTool {
    readonly category = "drill" as const;
    override readonly width: number = 4;
    override readonly length: number = 2.4;
    override readonly height: number = 1.9;
    override readonly color: [number, number, number] = [0.72, 0.12, 0.08];

    readonly drawbar: Vec3 = [0, 0.49, 2.6];
    readonly axle: number = 0;
    readonly mass: number = 2800;
    /** meters sown in one pass */
    readonly sowingWidth: number = 4;
    /** liters of seed it holds */
    readonly tank: number = 600;
    /** the seed in it */
    readonly hold: Hold = new Hold("wheat-seed", (good) => (good.endsWith("-seed") ? this.tank : 0));
    /** z of the coulters, where the seed goes in */
    readonly coulters: number = 0;
    readonly folds: boolean = false;
    /** meters its coulters are clear of the ground on the road, which its wheels let it down by to sow */
    readonly clearance: number = 0;

    override get toolWidth(): number {
        return this.sowingWidth;
    }

    override get toolAt(): number {
        return this.coulters;
    }

    protected override get sunk(): number {
        return this.tractor ? this.clearance * (1 - this.lift) : 0;
    }

    /** The wheels come up into the frame as it is let down on them. */
    override nodeShift(node: RigNode): Vec3 | null {
        return this.sunk > 0 && /^wheel/i.test(node.name) ? [0, this.sunk, 0] : super.nodeShift(node);
    }
}

/** Seconds in which a header goes from its wagon onto the feeder, or back. */
const HANDOVER = 2.5;

/**
 * What a header is taken along the roads on, lengthwise behind its combine. It comes with the header and always stays
 * its own: whatever the combine hasn't on its feeder is on here, a quarter turn round, its back to the wagon's right.
 */
export abstract class HeaderWagon extends Implement {
    readonly category = "header-wagon" as const;
    override readonly width: number = 2.4;
    override readonly height: number = 0.9;
    override readonly color: [number, number, number] = [0.2, 0.21, 0.23];
    readonly mass: number = 1500;

    /** what it is for: set by that when it is made */
    header: Header | null = null;
    /** where the header lies on it, in the wagon's frame: level with what a raised feeder holds, its middle over the wagon's */
    readonly cradle: Vec3 = [-0.325, 0.69, 0];

    override lineUp(): void {
        super.lineUp();
        this.header?.ride();
    }

    override follow(): void {
        super.follow();
        this.header?.ride();
    }

    override place(at: Point2, heading = 0): this {
        super.place(at, heading);
        this.header?.ride();
        return this;
    }

    /** Its beam on wheels, with the drawbar. */
    override parts(): VehiclePart[] {
        const wheel = (x: number, z: number): VehiclePart => ({ offset: [x, 0.35, z], size: [0.3, 0.7, 0.7], color: [0.1, 0.1, 0.11] });
        return [
            { offset: [0, 0.55, 0], size: [0.3, 0.2, this.length], color: this.color },
            { offset: [0, 0.55, (this.length / 2 + this.drawbar[2]) / 2], size: [0.14, 0.12, this.drawbar[2] - this.length / 2], color: this.color },
            ...[-1, 1].flatMap((side) => [-0.55, 0.55].map((z) => wheel(side * 0.95, this.axle + z))),
        ];
    }
}

/** The front of a combine that cuts the crop, where it comes off: on its wagon, or hooked onto the feeder to harvest. */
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
    /** what it is taken along on */
    abstract readonly wagon: HeaderWagon;
    /** how far it is on the wagon: 1 lying on it, 0 on the feeder, and in between on its way from one to the other */
    aboard = 1;
    /** set to have the combine lay it on the wagon, which it stands at */
    laying = false;

    /** Model nodes that turn while cutting. */
    readonly reelNode: string = "Reel";
    readonly augerNode: string = "Header_Auger";
    private reelAngle = 0;
    private augerAngle = 0;

    /** Whether it is where it is to be: on the feeder, or on the wagon. */
    get handedOver(): boolean {
        return this.aboard === (this.laying ? 1 : 0);
    }

    /** Turn the reel and the auger, driven by the combine. */
    turn(reel: number, auger: number): void {
        this.reelAngle += reel;
        this.augerAngle += auger;
    }

    override nodeMotion(node: RigNode): Quat | null {
        if (node.name === this.reelNode) return axisAngle([1, 0, 0], this.reelAngle);
        if (node.name === this.augerNode) return axisAngle([1, 0, 0], -this.augerAngle);
        return super.nodeMotion(node);
    }

    protected override tick(step: number): void {
        super.tick(step);
        if (this.tractor) this.aboard = Math.max(0, Math.min(1, this.aboard + (this.laying ? step : -step) / HANDOVER));
    }

    /** Lie on the wagon. */
    board(): void {
        this.aboard = 1;
        this.laying = false;
        this.ride();
    }

    /** Go where the wagon is, if it is on that. */
    ride(): void {
        if (this.tractor) return;
        this.heading = this.shownHeading = this.wagon.shownHeading + Math.PI / 2;
        this.position = this.wagon.toWorld(this.cradle[0], this.cradle[2]);
    }

    private get cradle(): Vec3 {
        return this.wagon.cradle;
    }

    /** Where it lies on the wagon. */
    private cradlePose(world: World): Pose {
        return compose(this.wagon.groundPose(world), { translation: this.cradle, rotation: axisAngle([0, 1, 0], Math.PI / 2), scale: 1 });
    }

    /** Off a combine it is on its wagon, so that is what is put somewhere, facing `heading`. */
    override place(at: Point2, heading = 0): this {
        if (this.tractor) return super.place(at, heading);
        this.aboard = 1;
        this.laying = false;
        this.wagon.place(at, heading);
        return this;
    }

    /** It is fixed to the feeder, so it turns as the combine does. */
    override follow(): void {
        this.lineUp();
    }

    override groundPose(world: World): Pose {
        const combine = this.tractor;
        if (!(combine instanceof Harvester)) return this.cradlePose(world);
        const held = compose(combine.groundPose(world), combine.headerPose(this));
        return this.aboard === 0 ? held : between(held, this.cradlePose(world), this.aboard * this.aboard * (3 - 2 * this.aboard));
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

/** The kinds of soil tool. */
export type TillageCategory = "plough" | "cultivator" | "disc-harrow" | "seedbed";

/** Share the next crop's yield gains from a field worked with each; a seedbed adds its share to that of what went before. */
export const TILLAGE_GAIN: Record<TillageCategory, number> = { plough: 0.1, cultivator: 0.05, "disc-harrow": 0.03, seedbed: 0.05 };

/**
 * Works the soil (see `src/fields/tillage.ts`). Its sizes are those it has folded for the road; `workingWidth` is
 * how wide it opens. The small ones are `mounted`.
 */
export abstract class Tillage extends FieldTool {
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

    /** Whether it has wings that open for work. */
    override get folds(): boolean {
        return this.workingWidth > this.width;
    }

    override get toolWidth(): number {
        return this.workingWidth;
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

/** How far something that moves from `from` to `to` of a machine's unfolding is, 0 to 1, starting and stopping gently. */
function unfolded(open: number, from: number, to: number): number {
    const t = Math.min(1, Math.max(0, (open - from) / (to - from)));
    return t * t * (3 - 2 * t);
}

/** Meters a boom's frame comes down from where it rides on the road, and how far above what grows it stays. */
const BOOM_DROP = 1.4;
const BOOM_CLEARANCE = 0.35;

/**
 * How a boom that folds along the machine turns: `Boom_L` and `Boom_R` swing out from its sides, then the `_Mid` and
 * `_Tip` sections on them unfold one after the other.
 */
function boomTurn(name: string, open: number): Quat | null {
    const section = /^Boom_([LR])(_Mid|_Tip)?$/.exec(name);
    if (!section) return null;
    const side = section[1] === "L" ? 1 : -1;
    const [from, to, turn] = section[2] === "_Tip" ? [0.55, 1, Math.PI] : section[2] ? [0.35, 0.85, Math.PI] : [0, 0.5, Math.PI / 2];
    return axisAngle([0, 1, 0], side * turn * unfolded(open, from, to));
}

/** The `Boom_Frame` that carries it comes down once the boom is clear of the machine, to just above a crop of this height. */
function boomDrop(name: string, open: number, crop: number): Vec3 | null {
    if (name !== "Boom_Frame") return null;
    return [0, -Math.max(0, Math.min(BOOM_DROP, BOOM_DROP + BOOM_CLEARANCE - crop)) * unfolded(open, 0.4, 0.95), 0];
}

/** Whether a machine spreads fertilizer, sprays or spreads manure. */
export type CareCategory = "spreader" | "sprayer" | "manure-spreader";

/** What can be put on a field: granules or liquid fertilizer, manure, or something against its weeds (see `src/fields/treatment.ts`). */
export type Treatment = "solid" | "liquid" | "herbicide" | "manure";

/**
 * Spreads fertilizer or sprays behind a tractor (see `src/fields/treatment.ts`). It never touches the ground, so it is
 * as heavy to pull as it weighs, and a mounted one stays up on the tractor's arms.
 */
export abstract class CropCare extends FieldTool {
    abstract override readonly category: CareCategory;
    override readonly workingSpeed: number = 6;
    readonly axle: number = 0;
    /** liters it holds */
    abstract readonly tank: number;
    /** what is in it now, or was last */
    readonly hold: Hold = new Hold("solid-fertilizer", () => this.tank);
    /** what it is out to put on a field, set by the job */
    load: Treatment | null = null;
    /** meters the crop under it stands, which a boom is carried over */
    cropHeight = 0;

    /** what kind of work it does */
    get care(): CareCategory {
        return this.category;
    }

    /** whether it is spreading or spraying now */
    get applying(): boolean {
        return !!this.tractor?.working && !this.tractor.holding;
    }

    /** kg fully loaded: a liter weighs about a kilo */
    override get grossMass(): number {
        return this.mass + this.tank;
    }

    override get span(): number {
        return this.width;
    }

    protected override get carried(): boolean {
        return this.tractor !== null;
    }
}

/** Throws fertilizer granules wide off two spinning discs. */
export abstract class Spreader extends CropCare {
    readonly category = "spreader" as const;
    readonly folds = false;
    override readonly color: [number, number, number] = [0.72, 0.14, 0.09];
    /** meters it spreads in one pass */
    abstract readonly spreadingWidth: number;
    /** the middle between the discs, in the vehicle's frame */
    abstract readonly discs: Vec3;
    private discAngle = 0;

    override get toolWidth(): number {
        return this.spreadingWidth;
    }

    override get toolAt(): number {
        return this.discs[2];
    }

    protected override tick(step: number): void {
        super.tick(step);
        if (this.applying) this.discAngle += 40 * step;
    }

    /** They turn outward at the back, against each other. */
    override nodeMotion(node: RigNode): Quat | null {
        const disc = /^Disc_([LR])$/.exec(node.name);
        return disc ? axisAngle([0, 1, 0], disc[1] === "L" ? this.discAngle : -this.discAngle) : super.nodeMotion(node);
    }
}

/** Throws manure out behind it with two upright beaters, off a floor that moves it back. */
export abstract class ManureSpreader extends CropCare {
    readonly category = "manure-spreader" as const;
    readonly folds = false;
    override readonly color: [number, number, number] = [0.2, 0.36, 0.2];
    /** meters it spreads in one pass */
    abstract readonly spreadingWidth: number;
    /** the middle between the beaters, in the vehicle's frame */
    abstract readonly discs: Vec3;
    override readonly hold: Hold = new Hold("manure", (good) => (good === "manure" ? this.tank : 0));
    private beaterAngle = 0;

    override get toolWidth(): number {
        return this.spreadingWidth;
    }

    override get toolAt(): number {
        return this.discs[2];
    }

    protected override tick(step: number): void {
        super.tick(step);
        if (this.applying) this.beaterAngle += 25 * step;
    }

    override nodeMotion(node: RigNode): Quat | null {
        const beater = /^Beater_([LR])$/.exec(node.name);
        return beater ? axisAngle([0, 1, 0], beater[1] === "L" ? this.beaterAngle : -this.beaterAngle) : super.nodeMotion(node);
    }
}

/** Sprays liquid fertilizer or herbicide from a boom that folds up for the road. */
export abstract class Sprayer extends CropCare {
    readonly category = "sprayer" as const;
    readonly folds = true;
    override readonly color: [number, number, number] = [0.13, 0.42, 0.22];
    /** meters its boom opens to */
    abstract readonly boomWidth: number;
    /** z of the boom */
    abstract readonly boom: number;

    override get toolWidth(): number {
        return this.boomWidth;
    }

    override get toolAt(): number {
        return this.boom;
    }

    override nodeMotion(node: RigNode): Quat | null {
        return boomTurn(node.name, this.open) ?? super.nodeMotion(node);
    }

    override nodeShift(node: RigNode): Vec3 | null {
        return boomDrop(node.name, this.open, this.cropHeight) ?? super.nodeShift(node);
    }
}

/** Waters a crop from a boom that folds up for the road, behind a tractor (see `src/fields/irrigation.ts`). */
export abstract class WaterTanker extends FieldTool {
    readonly category = "water-tanker" as const;
    override readonly workingSpeed: number = 6;
    override readonly color: [number, number, number] = [0.16, 0.38, 0.6];
    readonly folds = true;
    readonly axle: number = 0;
    /** liters it holds, and how many are in it */
    abstract readonly tank: number;
    water = 0;
    /** meters its boom opens to, and z of it */
    abstract readonly boomWidth: number;
    abstract readonly boom: number;
    /** meters the crop under it stands, which the boom is carried over */
    cropHeight = 0;

    /** whether it is watering now */
    get applying(): boolean {
        return !!this.tractor?.working && !this.tractor.holding;
    }

    /** kg fully loaded */
    override get grossMass(): number {
        return this.mass + this.tank;
    }

    override get span(): number {
        return this.width;
    }

    override get toolWidth(): number {
        return this.boomWidth;
    }

    override get toolAt(): number {
        return this.boom;
    }

    protected override get carried(): boolean {
        return this.tractor !== null;
    }

    override nodeMotion(node: RigNode): Quat | null {
        return boomTurn(node.name, this.open) ?? super.nodeMotion(node);
    }

    override nodeShift(node: RigNode): Vec3 | null {
        return boomDrop(node.name, this.open, this.cropHeight) ?? super.nodeShift(node);
    }
}

/** A sprayer with a cab, an engine and high wheels of its own, which needs a driver but no tractor. */
export abstract class SelfPropelledSprayer extends Vehicle {
    readonly category = "self-propelled" as const;
    readonly care = "sprayer" as const;
    override readonly topSpeed: number = 14;
    override readonly workingSpeed: number = 7;
    override readonly acceleration: number = 1.8;
    override readonly turnSpeed: number = 2.5;
    override readonly color: [number, number, number] = [0.13, 0.42, 0.22];
    override readonly fuelCapacity: number = 450;
    override readonly fuelPerKm: number = 4;
    override readonly engineSound: string | null = "sounds/tractor.mp3";

    /** engine power, horsepower */
    abstract readonly power: number;
    abstract readonly mass: number;
    abstract readonly tank: number;
    readonly hold: Hold = new Hold("liquid-fertilizer", () => this.tank);
    /** meters its boom opens to */
    abstract readonly boomWidth: number;
    /** z of the boom */
    abstract readonly boom: number;
    readonly folds = true;
    // The rest is as a sprayer behind a tractor has it.
    unfold = false;
    open = 0;
    load: Treatment | null = null;
    cropHeight = 0;

    get toolWidth(): number {
        return this.boomWidth;
    }

    get toolAt(): number {
        return this.boom;
    }

    get ready(): boolean {
        return this.open === (this.unfold ? 1 : 0);
    }

    get applying(): boolean {
        return this.working && !this.holding;
    }

    override place(at: Point2, heading = 0): this {
        this.unfold = false;
        this.open = 0;
        return super.place(at, heading);
    }

    protected override tick(step: number): void {
        super.tick(step);
        this.open = foldStep(this.open, this.unfold, step);
    }

    override nodeMotion(node: RigNode): Quat | null {
        return boomTurn(node.name, this.open) ?? super.nodeMotion(node);
    }

    override nodeShift(node: RigNode): Vec3 | null {
        return boomDrop(node.name, this.open, this.cropHeight) ?? super.nodeShift(node);
    }
}

/** What puts something on a field, whether a tractor takes it along or it drives itself. */
export type CareTool = CropCare | SelfPropelledSprayer;
export const isCareTool = (vehicle: Vehicle): vehicle is CareTool => vehicle instanceof CropCare || vehicle instanceof SelfPropelledSprayer;

/** What a tool has in it of what it puts on fields; null for one that puts nothing out. */
export const suppliesIn = (vehicle: Vehicle): Hold | null => (vehicle instanceof Drill || isCareTool(vehicle) ? vehicle.hold : null);

/** Meters a baler's pickup is raised to turn and on the road. */
const PICKUP_LIFT = 0.08;

/**
 * Presses the straw a combine left in rows, or the hay a mower did, into bales (see `src/fields/baling.ts`). Its pickup runs down the middle
 * behind the tractor, so it follows the rows however wide they were cut.
 */
export abstract class Baler extends FieldTool {
    readonly category = "baler" as const;
    override readonly workingSpeed: number = 4;
    override readonly width: number = 2.6;
    override readonly length: number = 8;
    override readonly height: number = 2.8;
    override readonly color: [number, number, number] = [0.21, 0.49, 0.17];
    readonly folds: boolean = false;

    /** meters of the ground it gathers from in one pass */
    abstract readonly pickupWidth: number;
    /** z of the pickup */
    abstract readonly pickupAt: number;
    abstract override readonly powerNeeded: number;
    /** the size of the bales it makes */
    abstract readonly bales: BaleKind;
    /** x and z of where a bale comes to lie as it leaves the chute */
    abstract readonly chute: Point2;

    /** kg in the chamber, and of what: a bale drops out when there is enough for one */
    chamber = 0;
    good: BaleGood = "straw";
    private pickupAngle = 0;
    private flywheelAngle = 0;
    private spin = 0;

    get bale(): BaleSize {
        return BALE_SIZES[this.bales];
    }

    override get toolWidth(): number {
        return this.pickupWidth;
    }

    override get toolAt(): number {
        return this.pickupAt;
    }

    protected override tick(step: number): void {
        super.tick(step);
        const on = this.tractor?.working && !this.tractor.holding ? step : -step;
        this.spin = Math.max(0, Math.min(1, this.spin + on / 2));
        this.pickupAngle += 7 * this.spin * step;
        this.flywheelAngle += 16 * this.spin * step;
    }

    /** The pickup's tines come up at the front, so its bottom runs forward. */
    override nodeMotion(node: RigNode): Quat | null {
        if (node.name === "Pickup") return axisAngle([1, 0, 0], -this.pickupAngle);
        if (node.name === "Flywheel") return axisAngle([0, 0, 1], this.flywheelAngle);
        if (node.name.startsWith("Gauge")) return axisAngle([1, 0, 0], this.odometer / node.radius);
        return super.nodeMotion(node);
    }

    override nodeShift(node: RigNode): Vec3 | null {
        return node.name === "Pickup" || node.name.startsWith("Gauge") ? [0, PICKUP_LIFT * this.lift, 0] : super.nodeShift(node);
    }
}

/** Meters a mower's cutting bar is raised to turn and on the road. */
const BAR_LIFT = 0.3;

/** Cuts grass and leaves it in rows to be baled (see `src/fields/mowing.ts`). */
export abstract class Mower extends FieldTool {
    readonly category = "mower" as const;
    override readonly workingSpeed: number = 7;
    override readonly color: [number, number, number] = [0.72, 0.13, 0.11];
    readonly folds: boolean = false;

    /** meters it cuts in one pass */
    abstract readonly cuttingWidth: number;
    /** z of the cutting bar */
    abstract readonly bar: number;
    /** meters its reels rise by while it is moved */
    protected readonly reelLift: number = BAR_LIFT;
    private reelAngle = 0;

    override get toolWidth(): number {
        return this.cuttingWidth;
    }

    override get toolAt(): number {
        return this.bar;
    }

    protected override tick(step: number): void {
        super.tick(step);
        if (this.tractor?.working && !this.tractor.heldUp) this.reelAngle += 14 * step;
    }

    /** The reel's fingers sweep the grass back over the bar. Those on wings stand upright in them until the wings are down. */
    override nodeMotion(node: RigNode): Quat | null {
        if (node.name === "Reel_L") return axisAngle([0, 1, 0], -this.reelAngle);
        if (node.name === "Reel_R") return axisAngle([0, 1, 0], this.reelAngle);
        return node.name === "Reel" ? axisAngle([1, 0, 0], -this.reelAngle) : super.nodeMotion(node);
    }

    override nodeShift(node: RigNode): Vec3 | null {
        const up = this.reelLift * this.lift;
        if (node.name === "Reel_L") return [-up * this.open, 0, 0];
        if (node.name === "Reel_R") return [up * this.open, 0, 0];
        return node.name === "Reel" ? [0, up, 0] : super.nodeShift(node);
    }
}

/** Meters across, up and along of a loaded pallet. */
export const PALLET: Vec3 = [1.2, 1.1, 1];

/** Carries bales behind a tractor, all of one size and good, in layers on its deck. */
export abstract class BaleTrailer extends Implement {
    readonly category = "bale-trailer" as const;
    override readonly width: number = 2.55;
    override readonly length: number = 9.7;
    override readonly height: number = 2.4;

    /** where the bales stand */
    abstract readonly deck: Deck;
    /** most cargo it carries, kg */
    abstract readonly cargoCapacity: number;
    /** whether it picks bales up off a field by itself */
    readonly selfLoading: boolean = false;

    /** how many bales are on it, and which */
    count = 0;
    kind: BaleKind = "medium";
    good: BaleGood = "straw";
    /** other goods on it, when there are no bales it picked up or takes to market: on pallets, or bales by their weight */
    readonly freight: Hold = new Hold("flour", (good) => (this.count === 0 && !this.selfLoading && ["pallet", "bale"].includes(GOODS[good].carried) ? this.cargoCapacity : 0));

    override get grossMass(): number {
        return this.mass + this.cargoCapacity;
    }

    /** kg of straw or hay on it */
    get load(): number {
        return this.count * BALE_SIZES[this.kind].mass;
    }

    /** How many bales of a kind it takes. */
    capacity(kind: BaleKind = this.kind): number {
        return deckCapacity(this.deck, kind, this.cargoCapacity);
    }

    /** How many more of a kind and good go on: none beside those of another. */
    roomFor(kind: BaleKind, good: BaleGood = "straw"): number {
        return this.freight.amount > 0 || (this.count > 0 && (this.kind !== kind || this.good !== good)) ? 0 : Math.max(0, this.capacity(kind) - this.count);
    }

    /** The bales to be seen on it: its own, or its freight as so many medium ones. */
    get bales(): { kind: BaleKind; good: BaleGood; count: number } {
        const { good, amount } = this.freight;
        if (amount <= 0 || !isBaleGood(good)) return { kind: this.kind, good: this.good, count: this.count };
        return { kind: "medium", good, count: Math.min(this.capacity("medium"), Math.ceil(amount / BALE_SIZES.medium.mass)) };
    }

    /** Where its bales are, in the trailer's frame. */
    balePoses(): Pose[] {
        const { kind, count } = this.bales;
        return Array.from({ length: count }, (_, i): Pose => ({ translation: deckSlot(this.deck, kind, i), rotation: IDENTITY, scale: 1 }));
    }

    /** Where the pallets on it are, in the trailer's frame: the more it carries, the more there are. */
    palletPoses(): Pose[] {
        const { good, amount } = this.freight;
        if (amount <= 0 || GOODS[good].carried !== "pallet") return [];
        const { floor, middle, length } = this.deck;
        const rows = Math.max(1, Math.floor(length / (PALLET[2] + 0.1)));
        const count = Math.min(2 * rows, Math.ceil((amount / this.cargoCapacity) * 2 * rows - 1e-6));
        return Array.from({ length: count }, (_, i): Pose => ({
            translation: [(i % 2 ? -0.5 : 0.5) * (PALLET[0] + 0.05), floor + PALLET[1] / 2, middle + ((rows - 1) / 2 - Math.floor(i / 2)) * (PALLET[2] + 0.1)],
            rotation: IDENTITY,
            scale: 1,
        }));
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

    override nodeMotion(node: RigNode): Quat | null {
        return this.bed.nodeMotion(node.name) ?? super.nodeMotion(node);
    }
}
