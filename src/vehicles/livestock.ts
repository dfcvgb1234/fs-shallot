import { GRAINS } from "../fields/crop-types";
import type { Good } from "../goods";
import { BarnWagon, LivestockTrailer, Tanker } from "./cargo";
import { type Implement, ManureSpreader } from "./categories";
import { axisAngle, type Quat, type Vec3 } from "./rig";
import type { RigNode, VehiclePart } from "./vehicle";

/** The machines that keep animals fed and bedded, and fetch what comes of them. All are in tow. */

const STEEL: [number, number, number] = [0.33, 0.36, 0.39];
const TYRE: [number, number, number] = [0.06, 0.06, 0.07];

/** Two wheels, their middle `axle` meters from the vehicle's. */
const wheels = (axle: number, across = 1.05): VehiclePart[] => [-1, 1].map((side): VehiclePart => ({ offset: [side * across, 0.55, axle], size: [0.4, 1.1, 1.1], color: TYRE }));
/** The bar from the body to the tractor. */
const drawbar = (from: number, to: number): VehiclePart => ({ offset: [0, 0.6, (from + to) / 2], size: [0.2, 0.2, to - from], color: STEEL });

/** What stands in for a model until it is there: its body from `bottom` up, a pair of wheels for each of `axles`, and its drawbar. */
const boxes = ({ width, length, height, color, drawbar: eye }: Implement, bottom: number, ...axles: number[]): VehiclePart[] => [
    { offset: [0, (bottom + height) / 2, 0], size: [width * 0.9, height - bottom, length * 0.95], color },
    ...axles.flatMap((axle) => wheels(axle, width * 0.4)),
    drawbar(length / 2, eye[2]),
];

/** An open tub with upright augers that cut up hay and mix grain. */
export abstract class FeedMixer extends BarnWagon {
    readonly category = "feed-mixer" as const;
    override readonly color: [number, number, number] = [0.72, 0.14, 0.09];
    private augerAngle = 0;

    protected override tick(step: number): void {
        super.tick(step);
        if (this.handling) this.augerAngle += 3 * step;
    }

    /** Two augers turn against each other. */
    override nodeMotion(node: RigNode): Quat | null {
        return /^Auger/.test(node.name) ? axisAngle([0, 1, 0], node.name === "Auger_Rear" ? -this.augerAngle : this.augerAngle) : super.nodeMotion(node);
    }
}

/** A round tub on one axle. */
export class SmallFeedMixer extends FeedMixer {
    readonly model = "Feed mixer wagon 5 t";
    override readonly asset = "models/feed-mixer-small.glb";
    override readonly width = 2.42;
    override readonly length = 2.94;
    override readonly height = 2.36;
    override readonly color: [number, number, number] = [0.2, 0.42, 0.22];
    readonly drawbar: Vec3 = [0, 0.49, 2.6];
    readonly axle = -0.86;
    readonly mass = 2600;
    readonly cargoCapacity = 5000;
    readonly carries: Partial<Record<Good, number>> = { hay: 5000, ...Object.fromEntries(GRAINS.map((grain) => [grain, 6000])) };
    readonly hold = this.holdOf();

    override parts(): VehiclePart[] {
        return boxes(this, 0.7, this.axle);
    }
}

export class MediumFeedMixer extends FeedMixer {
    readonly model = "Feed mixer wagon";
    override readonly asset = "models/feed-mixer.glb";
    override readonly width = 2.5;
    override readonly length = 4.4;
    override readonly height = 2.8;
    readonly drawbar: Vec3 = [0, 0.49, 3.25];
    readonly axle = -0.95;
    readonly mass = 5000;
    readonly cargoCapacity = 9000;
    readonly carries: Partial<Record<Good, number>> = { hay: 9000, ...Object.fromEntries(GRAINS.map((grain) => [grain, 11_000])) };
    readonly hold = this.holdOf();

    override parts(): VehiclePart[] {
        return [{ offset: [0, 1.8, -0.4], size: [this.width, 2, 3.6], color: this.color }, ...wheels(this.axle), drawbar(1.4, 3.25)];
    }
}

/** A long tub over two augers, with a belt across its front that puts the feed out to either side. */
export class LargeFeedMixer extends FeedMixer {
    readonly model = "Feed mixer wagon 16 t";
    override readonly asset = "models/feed-mixer-large.glb";
    override readonly width = 2.5;
    override readonly length = 6.76;
    override readonly height = 2.98;
    override readonly color: [number, number, number] = [0.2, 0.42, 0.22];
    readonly drawbar: Vec3 = [0, 0.49, 4.4];
    readonly axle = -1.35;
    readonly mass = 7500;
    readonly cargoCapacity = 16_000;
    readonly carries: Partial<Record<Good, number>> = { hay: 16_000, ...Object.fromEntries(GRAINS.map((grain) => [grain, 19_500])) };
    readonly hold = this.holdOf();

    override parts(): VehiclePart[] {
        return boxes(this, 0.8, -0.75, -1.95);
    }
}

/** Chops straw and blows it out over the bedding through a chute that turns. */
export abstract class StrawBlower extends BarnWagon {
    readonly category = "straw-blower" as const;
    override readonly color: [number, number, number] = [0.8, 0.5, 0.1];
    /** how far its chute is turned to the back, 0 to 1 */
    private turned = 0;

    protected override tick(step: number): void {
        super.tick(step);
        this.turned = Math.min(1, Math.max(0, this.turned + (this.handling < 0 ? step : -step) / 4));
    }

    override nodeMotion(node: RigNode): Quat | null {
        return node.name === "Chute" ? axisAngle([0, 1, 0], Math.PI * this.turned) : super.nodeMotion(node);
    }
}

/** A low cradle for one round bale at a time. */
export class SmallStrawBlower extends StrawBlower {
    readonly model = "Straw blower 2 t";
    override readonly asset = "models/straw-blower-small.glb";
    override readonly width = 2.04;
    override readonly length = 5.3;
    override readonly height = 2.33;
    readonly drawbar: Vec3 = [0, 0.49, 2.3];
    readonly axle = -0.75;
    readonly mass = 1500;
    readonly cargoCapacity = 2000;
    readonly carries: Partial<Record<Good, number>> = { straw: 2000 };
    readonly hold = this.holdOf();

    override parts(): VehiclePart[] {
        return boxes(this, 0.5, this.axle);
    }
}

export class MediumStrawBlower extends StrawBlower {
    readonly model = "Straw blower";
    override readonly asset = "models/straw-blower.glb";
    override readonly width = 2.4;
    override readonly length = 5.5;
    override readonly height = 3.18;
    readonly drawbar: Vec3 = [0, 0.49, 2.9];
    readonly axle = -0.95;
    readonly mass = 3500;
    readonly cargoCapacity = 4000;
    readonly carries: Partial<Record<Good, number>> = { straw: 4000 };
    readonly hold = this.holdOf();

    override parts(): VehiclePart[] {
        return [
            { offset: [0, 1.4, -0.7], size: [this.width, 1.5, 4], color: this.color },
            { offset: [0.23, 2.6, 1.5], size: [0.4, 1.1, 0.4], color: STEEL },
            ...wheels(this.axle),
            drawbar(1.3, 2.9),
        ];
    }
}

/** A long chamber on two axles, with two drums that tear big bales apart. */
export class LargeStrawBlower extends StrawBlower {
    readonly model = "Straw blower 8 t";
    override readonly asset = "models/straw-blower-large.glb";
    override readonly width = 2.5;
    override readonly length = 8.74;
    override readonly height = 3.24;
    readonly drawbar: Vec3 = [0, 0.49, 4.3];
    readonly axle = -1.3;
    readonly mass = 5500;
    readonly cargoCapacity = 8000;
    readonly carries: Partial<Record<Good, number>> = { straw: 8000 };
    readonly hold = this.holdOf();

    override parts(): VehiclePart[] {
        return boxes(this, 0.8, -0.75, -1.85);
    }
}

/** A short barrel on one axle. */
export class SmallMilkTanker extends Tanker {
    readonly model = "Milk tanker 5,000 L";
    override readonly asset = "models/milk-tanker-small.glb";
    override readonly width = 2.2;
    override readonly length = 4.06;
    override readonly height = 2.51;
    readonly drawbar: Vec3 = [0, 0.49, 3.05];
    readonly axle = -0.35;
    readonly mass = 2000;
    readonly tank = 5000;

    override carries(good: Good): boolean {
        return good === "milk";
    }

    override parts(): VehiclePart[] {
        return boxes(this, 0.9, this.axle);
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

/** A long barrel on three axles. */
export class LargeMilkTanker extends Tanker {
    readonly model = "Milk tanker 18,000 L";
    override readonly asset = "models/milk-tanker-large.glb";
    override readonly width = 2.48;
    override readonly length = 8.8;
    override readonly height = 3.07;
    readonly drawbar: Vec3 = [0, 0.49, 5.9];
    readonly axle = -0.8;
    readonly mass = 5800;
    readonly tank = 18_000;

    override carries(good: Good): boolean {
        return good === "milk";
    }

    override parts(): VehiclePart[] {
        return boxes(this, 1, 0.45, -0.8, -2.05);
    }
}

/** A short one on one axle, for a few animals. */
export class SmallLivestockHauler extends LivestockTrailer {
    readonly model = "Livestock trailer, 4 cattle";
    override readonly asset = "models/livestock-trailer-small.glb";
    override readonly width = 2.01;
    override readonly length = 3.8;
    override readonly height = 2.64;
    readonly drawbar: Vec3 = [0, 0.49, 3.2];
    readonly axle = -0.3;
    readonly mass = 1500;
    readonly cargoCapacity = 2800;
    readonly spaces = { cattle: 4, pigs: 20, sheep: 16 };

    override parts(): VehiclePart[] {
        return boxes(this, 0.6, this.axle);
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

/** A long one on three axles, with gates between the animals. */
export class LargeLivestockHauler extends LivestockTrailer {
    readonly model = "Livestock trailer, 18 cattle";
    override readonly asset = "models/livestock-trailer-large.glb";
    override readonly width = 2.58;
    override readonly length = 9.8;
    override readonly height = 3.06;
    readonly drawbar: Vec3 = [0, 0.49, 6.5];
    readonly axle = -0.8;
    readonly mass = 6500;
    readonly cargoCapacity = 12_600;
    readonly spaces = { cattle: 18, pigs: 90, sheep: 72 };

    override parts(): VehiclePart[] {
        return boxes(this, 0.7, 0.35, -0.8, -1.95);
    }
}

/** A narrow tub between two high wheels. */
export class SmallManureSpreader extends ManureSpreader {
    readonly model = "Manure spreader 5,000 L";
    override readonly asset = "models/manure-spreader-small.glb";
    override readonly width = 2.32;
    override readonly length = 5.56;
    override readonly height = 2.13;
    readonly drawbar: Vec3 = [0, 0.49, 3.45];
    override readonly axle = -0.4;
    readonly mass = 2500;
    readonly tank = 5000;
    readonly spreadingWidth = 8;
    readonly discs: Vec3 = [0, 1.1, -2.4];

    override parts(): VehiclePart[] {
        return boxes(this, 0.8, this.axle);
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

/** A long tub on two axles, with tall beaters. */
export class LargeManureSpreader extends ManureSpreader {
    readonly model = "Manure spreader 18,000 L";
    override readonly asset = "models/manure-spreader-large.glb";
    override readonly width = 2.56;
    override readonly length = 9.32;
    override readonly height = 2.9;
    readonly drawbar: Vec3 = [0, 0.49, 5.7];
    override readonly axle = -0.45;
    readonly mass = 6000;
    readonly tank = 18_000;
    readonly spreadingWidth = 16;
    readonly discs: Vec3 = [0, 1.4, -4.2];

    override parts(): VehiclePart[] {
        return boxes(this, 0.9, 0.35, -1.25);
    }
}
