import { DARK, lights, RUBBER, STEEL } from "./fittings";
import { paint, Part, type V3, wheel } from "./shapes";

/** The wagons that combine headers lie on, lengthwise: a beam on two axles, with arms that hold the header just over the wheels. */

const GREY = paint("Frame", 0x4a5157);
const PAD = paint("Pad", 0x26282a, 0.95);

/** Heights of the beam's middle, and of what the header lies on. */
const BEAM = 0.46;
const REST = 0.68;

interface Wagon {
    length: number;
    /** z of the drawbar eye, and of the middle of the axles */
    drawbar: number;
    axle: number;
}

function headerWagon({ length, drawbar, axle }: Wagon): Part {
    const body = new Part("Body");
    const [front, back] = [length / 2, -length / 2];
    body.bar(GREY, [0, BEAM, back], [0, BEAM, front], 0.22, 0.22);
    // The drawbar, with a jack folded up along it.
    for (const s of [1, -1]) body.bar(GREY, [s * 0.45, BEAM, front - 0.7], [s * 0.05, 0.54, drawbar - 0.2], 0.09, 0.12);
    body.bar(GREY, [-0.45, BEAM, front - 0.7], [0.45, BEAM, front - 0.7], 0.12, 0.12);
    body.rod(STEEL, [0, 0.54, drawbar - 0.4], [0, 0.55, drawbar - 0.06], 0.045, 0.045, 8);
    body.turned(STEEL, [0, 0.55, drawbar], "y", [[0.05, -0.03], [0.1, -0.03], [0.1, 0.03], [0.05, 0.03]], 14, true);
    body.rod(DARK, [0.16, 0.5, drawbar - 1.1], [0.16, 0.95, drawbar - 1.1], 0.04, 0.04, 8);
    // Arms with pads, and a lip on the side the header's knife is on.
    const arms = Math.round(length / 2.4);
    for (let i = 0; i <= arms; i++) {
        const z = back + 0.35 + (i / arms) * (length - 0.7);
        // Not through a wheel.
        if (Math.abs(Math.abs(z - axle) - 0.55) < 0.4) continue;
        body.bar(GREY, [-1.2, 0.58, z], [1.2, 0.58, z], 0.1, 0.1);
        body.bar(GREY, [-0.1, BEAM, z], [0.1, BEAM, z], 0.3, 0.3);
        for (const x of [-0.85, 0.7]) body.box(PAD, [x, REST - 0.025, z], [0.5, 0.05, 0.16]);
        body.bar(GREY, [1.18, 0.56, z], [1.26, 0.86, z], 0.06, 0.06);
    }
    for (const dz of [-0.55, 0.55]) {
        body.bar(DARK, [-0.95, 0.32, axle + dz], [0.95, 0.32, axle + dz], 0.09, 0.09);
        body.bar(DARK, [0, 0.32, axle + dz], [0, BEAM, axle + dz], 0.2, 0.3);
        for (const s of [1, -1] as const) {
            const at: V3 = [s * 0.98, 0.32, axle + dz];
            wheel(body.part(`Wheel_${dz > 0 ? "A" : "B"}_${s > 0 ? "L" : "R"}`, at), s, { radius: 0.32, width: 0.24, rim: 0.19, tyre: RUBBER, disc: STEEL, hub: DARK, lugs: 10 });
        }
    }
    lights(body, 2.3, 0.5, back - 0.06);
    body.part("Hitch", [0, 0.55, drawbar]);
    return body;
}

export const shortHeaderWagon = (): Part => headerWagon({ length: 10, drawbar: 6.2, axle: -2.2 });
export const longHeaderWagon = (): Part => headerWagon({ length: 12.9, drawbar: 7.65, axle: -2.9 });
