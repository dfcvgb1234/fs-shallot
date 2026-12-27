import { type Good, GOODS } from "../goods";
import { BaleTrailer, Implement, Tractor, Trailer, Truck } from "./categories";
import { type Cargo, Hold } from "./hold";
import type { Vehicle } from "./vehicle";

/** Something in tow that takes liquids from one store to another. A model gives its sizes, `drawbar`, `axle`, `mass`, `tank` and `parts`. */
export abstract class Tanker extends Implement {
    readonly category = "tanker" as const;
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
}

/** What a vehicle carries goods in, or what a tractor has in tow does; null for one that carries none. */
export function cargoOf(vehicle: Vehicle): Cargo | null {
    if (vehicle instanceof Tractor) return vehicle.implement && cargoOf(vehicle.implement);
    if (vehicle instanceof Truck || vehicle instanceof Trailer) return vehicle.bed;
    if (vehicle instanceof Tanker || vehicle instanceof LivestockTrailer) return vehicle.hold;
    return vehicle instanceof BaleTrailer ? vehicle.freight : null;
}
