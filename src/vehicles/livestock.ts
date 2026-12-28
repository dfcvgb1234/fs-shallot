import { GRAINS } from "../fields/crop-types";
import type { Good } from "../goods";
import { BarnWagon, LivestockTrailer, Tanker } from "./cargo";
import { ManureSpreader } from "./categories";
import { axisAngle, type Quat, type Vec3 } from "./rig";
import type { RigNode, VehiclePart } from "./vehicle";

/** The machines that keep animals fed and bedded, and fetch what comes of them. All are in tow. */

const STEEL: [number, number, number] = [0.33, 0.36, 0.39];
const TYRE: [number, number, number] = [0.06, 0.06, 0.07];

/** Two wheels, their middle `axle` meters from the vehicle's. */
const wheels = (axle: number, across = 1.05): VehiclePart[] => [-1, 1].map((side): VehiclePart => ({ offset: [side * across, 0.55, axle], size: [0.4, 1.1, 1.1], color: TYRE }));
/** The bar from the body to the tractor. */
const drawbar = (from: number, to: number): VehiclePart => ({ offset: [0, 0.6, (from + to) / 2], size: [0.2, 0.2, to - from], color: STEEL });

/** An open tub with an upright auger that cuts up hay and mixes grain. */
export class FeedMixer extends BarnWagon {
    readonly model = "Feed mixer wagon";
    readonly category = "feed-mixer" as const;
    override readonly asset = "models/feed-mixer.glb";
    override readonly width = 2.5;
    override readonly length = 4.4;
    override readonly height = 2.8;
    override readonly color: [number, number, number] = [0.72, 0.14, 0.09];
    readonly drawbar: Vec3 = [0, 0.49, 3.25];
    readonly axle = -0.95;
    readonly mass = 5000;
    readonly cargoCapacity = 9000;
    readonly carries: Partial<Record<Good, number>> = { hay: 9000, ...Object.fromEntries(GRAINS.map((grain) => [grain, 11_000])) };
    readonly hold = this.holdOf();
    private augerAngle = 0;

    protected override tick(step: number): void {
        super.tick(step);
        if (this.handling) this.augerAngle += 3 * step;
    }

    override nodeMotion(node: RigNode): Quat | null {
        return node.name === "Auger" ? axisAngle([0, 1, 0], this.augerAngle) : super.nodeMotion(node);
    }

    override parts(): VehiclePart[] {
        return [{ offset: [0, 1.8, -0.4], size: [this.width, 2, 3.6], color: this.color }, ...wheels(this.axle), drawbar(1.4, 3.25)];
    }
}

/** Chops straw and blows it out over the bedding through a chute that turns. */
export class StrawBlower extends BarnWagon {
    readonly model = "Straw blower";
    readonly category = "straw-blower" as const;
    override readonly asset = "models/straw-blower.glb";
    override readonly width = 2.4;
    override readonly length = 5.5;
    override readonly height = 3.18;
    override readonly color: [number, number, number] = [0.8, 0.5, 0.1];
    readonly drawbar: Vec3 = [0, 0.49, 2.9];
    readonly axle = -0.95;
    readonly mass = 3500;
    readonly cargoCapacity = 4000;
    readonly carries: Partial<Record<Good, number>> = { straw: 4000 };
    readonly hold = this.holdOf();
    /** how far its chute is turned to the back, 0 to 1 */
    private turned = 0;

    protected override tick(step: number): void {
        super.tick(step);
        this.turned = Math.min(1, Math.max(0, this.turned + (this.handling < 0 ? step : -step) / 4));
    }

    override nodeMotion(node: RigNode): Quat | null {
        return node.name === "Chute" ? axisAngle([0, 1, 0], Math.PI * this.turned) : super.nodeMotion(node);
    }

    override parts(): VehiclePart[] {
        return [
            { offset: [0, 1.4, -0.7], size: [this.width, 1.5, 4], color: this.color },
            { offset: [0.23, 2.6, 1.5], size: [0.4, 1.1, 0.4], color: STEEL },
            ...wheels(this.axle),
            drawbar(1.3, 2.9),
        ];
    }
}

/** A steel barrel on two axles, for milk alone. */
export class MilkTanker extends Tanker {
    readonly model = "Milk tanker";
    override readonly asset = "models/milk-tanker.glb";
    override readonly width = 2.48;
    override readonly length = 6.6;
    override readonly height = 2.81;
    readonly drawbar: Vec3 = [0, 0.49, 5];
    readonly axle = -1;
    readonly mass = 4000;
    readonly tank = 10_000;

    override carries(good: Good): boolean {
        return good === "milk";
    }

    override parts(): VehiclePart[] {
        return [{ offset: [0, 1.8, 0], size: [2.2, 1.9, 6.4], color: this.color }, ...wheels(-0.35), ...wheels(-1.65), drawbar(3.2, 5)];
    }
}

/** A roofed trailer with slats at its sides, and a ramp at the back. */
export class LivestockHauler extends LivestockTrailer {
    readonly model = "Livestock trailer";
    override readonly asset = "models/livestock-trailer.glb";
    override readonly width = 2.54;
    override readonly length = 7.2;
    override readonly height = 2.91;
    readonly drawbar: Vec3 = [0, 0.49, 5.1];
    readonly axle = -0.78;
    readonly mass = 3000;
    readonly cargoCapacity = 7000;
    readonly spaces = { cattle: 10, pigs: 50, sheep: 40 };

    override parts(): VehiclePart[] {
        return [{ offset: [0, 1.85, 0], size: [2.4, 2.1, 7], color: this.color }, ...wheels(-0.2), ...wheels(-1.35), drawbar(3.5, 5.1)];
    }
}

/** A deep trailed box with two upright beaters at the back. */
export class TrailedManureSpreader extends ManureSpreader {
    readonly model = "Manure spreader";
    override readonly asset = "models/manure-spreader.glb";
    override readonly width = 2.54;
    override readonly length = 8;
    override readonly height = 2.6;
    readonly drawbar: Vec3 = [0, 0.49, 4.75];
    override readonly axle = -0.45;
    readonly mass = 4000;
    readonly tank = 10_000;
    readonly spreadingWidth = 12;
    readonly discs: Vec3 = [0, 1.3, -3.7];

    override parts(): VehiclePart[] {
        return [
            { offset: [0, 1.5, 0], size: [2.1, 1.3, 6.4], color: this.color },
            ...[-1, 1].map((side): VehiclePart => ({ offset: [side * 0.42, 1.6, -3.47], size: [0.5, 1.6, 0.5], color: STEEL })),
            ...wheels(this.axle),
            drawbar(3.2, 4.75),
        ];
    }
}
