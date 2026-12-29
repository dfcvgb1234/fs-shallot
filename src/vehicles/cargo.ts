import { type Good, GOODS } from "../goods";
import { BaleTrailer, Carrier, Implement, Trailer, Truck } from "./categories";
import { type BarnUse, type Cargo, Flow, Hold } from "./hold";
import { axisAngle, type Quat } from "./rig";
import type { RigNode, Vehicle, VehicleCategory } from "./vehicle";

/** Something in tow that takes liquids from one store to another. A model gives its sizes, `drawbar`, `axle`, `mass`, `tank` and `parts`. */
export abstract class Tanker extends Implement {
    readonly category: "tanker" | "semi-trailer" = "tanker";
    override readonly color: [number, number, number] = [0.75, 0.77, 0.78];
    /** liters it holds */
    abstract readonly tank: number;
    /** what it carries; a model for one liquid alone overrides `carries` */
    readonly hold: Hold = new Hold("milk", (good) => (this.carries(good) ? this.tank : 0));

    carries(good: Good): boolean {
        return GOODS[good].carried === "liquid";
    }

    /** a liter weighs about a kilo */
    override get grossMass(): number {
        return this.mass + this.tank;
    }
}

/** A closed box on wheels for goods on pallets. A model gives its sizes, `drawbar`, `axle`, `mass`, `cargoCapacity` and `parts`. */
export abstract class BoxTrailer extends Implement {
    readonly category = "semi-trailer" as const;
    /** most cargo it carries, kg */
    abstract readonly cargoCapacity: number;
    readonly hold: Hold = new Hold("flour", (good) => (GOODS[good].carried === "pallet" ? this.cargoCapacity : 0));

    override get grossMass(): number {
        return this.mass + this.cargoCapacity;
    }
}

export type Animal = "pigs" | "cattle" | "sheep";

/** Something in tow that takes animals along. A model gives its sizes, `drawbar`, `axle`, `mass`, `cargoCapacity`, `spaces` and `parts`. */
export abstract class LivestockTrailer extends Implement {
    readonly category = "livestock-trailer" as const;
    override readonly color: [number, number, number] = [0.62, 0.65, 0.66];
    /** how many of each it takes, when it takes only those */
    abstract readonly spaces: Record<Animal, number>;
    /** most cargo it carries, kg */
    abstract readonly cargoCapacity: number;
    readonly hold: Hold = new Hold("cattle", (good) => (good in this.spaces ? this.spaces[good as Animal] : 0));

    override get grossMass(): number {
        return this.mass + this.cargoCapacity;
    }

    private readonly flow = new Flow();
    /** how far its ramp is down, 0 to 1 */
    private ramp = 0;

    protected override tick(step: number): void {
        super.tick(step);
        const down = this.flow.watch(this.hold.amount, step) !== 0;
        this.ramp = Math.min(1, Math.max(0, this.ramp + (down ? step : -step) / RAMP_TIME));
    }

    override nodeMotion(node: RigNode): Quat | null {
        return node.name === "Ramp" ? axisAngle([1, 0, 0], RAMP_DOWN * this.ramp) : super.nodeMotion(node);
    }
}

/** Radians the ramp at the back of a livestock trailer turns to reach the ground, and seconds that takes. */
const RAMP_DOWN = -1.94;
const RAMP_TIME = 4;

/** What a wagon that serves barns is for, as its category says. */
export const BARN_WAGONS = { "feed-mixer": "feed", "straw-blower": "bedding" } as const satisfies Partial<Record<VehicleCategory, BarnUse>>;

/** Fetches feed or straw from the stores and puts it out for the animals in a barn: nothing else gets it to them. A model gives its sizes, `drawbar`, `axle`, `mass`, `cargoCapacity` and `carries`. */
export abstract class BarnWagon extends Implement {
    abstract override readonly category: keyof typeof BARN_WAGONS;
    /** most cargo it carries, kg */
    abstract readonly cargoCapacity: number;
    /** how much of each good it takes, when it takes only that */
    abstract readonly carries: Partial<Record<Good, number>>;
    private readonly flow = new Flow();
    /** 1 while it is loaded, -1 while it is emptied, else 0 */
    protected handling = 0;
    /** what is in it: see `holdOf` */
    abstract readonly hold: Hold;

    get use(): BarnUse {
        return BARN_WAGONS[this.category];
    }

    /** The hold of a model that `carries` something, once it says what. */
    protected holdOf(): Hold {
        return new Hold(Object.keys(this.carries)[0] as Good, (good) => this.carries[good] ?? 0, this.use);
    }

    override get grossMass(): number {
        return this.mass + this.cargoCapacity;
    }

    protected override tick(step: number): void {
        super.tick(step);
        this.handling = this.flow.watch(this.hold.amount, step);
    }
}

/** What a vehicle carries goods in, or what it has in tow does; null for one that carries none. */
export function cargoOf(vehicle: Vehicle): Cargo | null {
    if (vehicle instanceof Carrier) return vehicle.implement && cargoOf(vehicle.implement);
    if (vehicle instanceof Truck || vehicle instanceof Trailer) return vehicle.bed;
    if (vehicle instanceof Tanker || vehicle instanceof BoxTrailer || vehicle instanceof LivestockTrailer || vehicle instanceof BarnWagon) return vehicle.hold;
    return vehicle instanceof BaleTrailer ? vehicle.freight : null;
}
