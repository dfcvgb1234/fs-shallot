import { AMBER, BLACK, DARK, GLASS, LAMP, ladder, RED_LIGHT, RUBBER, STAINLESS, STEEL } from "./fittings";
import { paint, type Paint, Part, type V3, wheel } from "./shapes";

/** A wheel loader, and the front loader that goes on the medium tractor (sizes and angles: `src/vehicles/loaders.ts`). */

const YELLOW = paint("Loader yellow", 0xdb9d1a);
const BLUE = paint("Loader blue", 0x1b4a9c);
const EDGE = paint("Cutting edge", 0x6d7276, 0.5, 0.3);

/** An open bucket about its pin, lying flat: `w` wide, 1 m from the pin to its edge, its floor `low` under the pin. */
function bucket(arm: Part, at: V3, paint: Paint, w: number, height: number, low: number): void {
    const part = arm.part("Bucket", at);
    // Bent plate: along the floor from the edge, up the back and forward over the top.
    const inside: [number, number][] = [[-low + 0.03, 0.95], [-low + 0.03, 0.2], [-low + 0.16, 0.03], [height * 0.55 - low, 0.0], [height - low, 0.26]];
    for (let i = 1; i < inside.length; i++) {
        const [[y0, z0], [y1, z1]] = [inside[i - 1]!, inside[i]!];
        const l = Math.hypot(y1 - y0, z1 - z0);
        const [ny, nz] = [((z1 - z0) / l) * 0.05, (-(y1 - y0) / l) * 0.05];
        part.plate(paint, 0, w, [[y0, z0], [y1, z1], [y1 + ny, z1 + nz], [y0 + ny, z0 + nz]]);
    }
    for (const s of [1, -1]) {
        part.plate(paint, s * (w / 2 - 0.02), 0.045, [[-low, 0.95], [-low, 0.18], [-low + 0.14, -0.02], [height * 0.55 - low, -0.04], [height - low, 0.24], [height * 0.62 - low, 0.55]]);
        // What it is pinned to the arms by.
        part.plate(DARK, s * 0.62, 0.07, [[-0.12, 0.05], [0.42, 0.05], [0.36, -0.12], [0.0, -0.14]]);
    }
    part.box(EDGE, [0, -low + 0.015, 0.95], [w, 0.03, 0.12]);
}

export function wheelLoader(): Part {
    const body = new Part("Body");
    const looks = { radius: 0.72, width: 0.56, rim: 0.36, tyre: RUBBER, disc: YELLOW, hub: DARK, lugs: 14 };
    for (const [name, z] of [["Front", 1.2], ["Rear", -1.8]] as const) {
        for (const s of [1, -1] as const) wheel(body.part(`Wheel_${name}_${s > 0 ? "L" : "R"}`, [s * 1.02, 0.72, z]), s, looks);
        body.bar(DARK, [-0.9, 0.72, z], [0.9, 0.72, z], 0.24, 0.24);
    }
    // The rear frame with the engine, and the counterweight behind it.
    body.box(DARK, [0, 0.95, -1.4], [0.9, 0.5, 3.4]);
    body.plate(YELLOW, 0, 1.5, [[1.15, -1.25], [2.05, -1.25], [2.02, -2.4], [1.82, -3.25], [1.15, -3.3]]);
    body.plate(DARK, 0, 2.3, [[0.62, -3.1], [1.18, -3.05], [1.18, -3.45], [0.95, -3.58], [0.66, -3.5]]);
    for (const y of [1.3, 1.45, 1.6, 1.75]) for (const s of [1, -1]) body.box(BLACK, [s * 0.752, y, -2.4], [0.02, 0.07, 1.2]);
    body.box(BLACK, [0, 1.5, -3.29], [1.1, 0.5, 0.04]);
    body.rod(STAINLESS, [0.42, 2.0, -1.75], [0.42, 2.6, -1.75], 0.055, 0.055, 12);
    for (const s of [1, -1]) {
        body.box(RED_LIGHT, [s * 0.62, 1.68, -3.3], [0.16, 0.12, 0.05]);
        // Mudguards.
        for (const z of [1.2, -1.8]) body.plate(BLACK, s * 1.02, 0.54, [[1.28, z + 0.7], [1.5, z + 0.34], [1.5, z - 0.34], [1.28, z - 0.7], [1.24, z - 0.67], [1.45, z - 0.32], [1.45, z + 0.32], [1.24, z + 0.67]]);
    }
    // The cab: posts, glass and roof, on its platform over the joint.
    body.box(DARK, [0, 1.2, -0.45], [1.7, 0.14, 1.7]);
    body.box(YELLOW, [0, 1.46, -0.5], [1.44, 0.4, 1.36]);
    body.plate(GLASS, 0, 1.38, [[1.66, -1.14], [2.86, -1.08], [2.86, 0.06], [1.66, 0.16]]);
    for (const s of [1, -1]) {
        for (const [a, b] of [[0.18, 0.08], [-1.16, -1.1], [-0.5, -0.5]] as const) body.bar(DARK, [s * 0.7, 1.62, a], [s * 0.7, 2.88, b], 0.07, 0.07);
        body.box(LAMP, [s * 0.52, 2.98, 0.17], [0.2, 0.11, 0.06]);
        body.bar(BLACK, [s * 0.7, 2.5, 0.12], [s * 1.02, 2.46, 0.3], 0.03, 0.03);
        body.box(BLACK, [s * 1.05, 2.3, 0.3], [0.18, 0.34, 0.05]);
    }
    body.box(YELLOW, [0, 2.95, -0.5], [1.58, 0.13, 1.5]);
    body.rod(AMBER, [-0.5, 3.0, -0.95], [-0.5, 3.1, -0.95], 0.07, 0.06, 12);
    ladder(body, STEEL, [1.0, 0.5, -0.55], [0.86, 1.25, -0.55], [0, 0, 0.4], 3);
    // The front frame, and the tower that the arms are hinged on.
    body.box(DARK, [0, 0.95, 1.05], [0.8, 0.45, 1.5]);
    for (const s of [1, -1]) body.plate(YELLOW, s * 0.36, 0.09, [[0.8, 0.35], [2.0, 0.55], [2.0, 0.85], [1.2, 1.75], [0.8, 1.8]]);

    const arm = body.part("Loader_Arm", [0, 1.85, 0.7]);
    for (const s of [1, -1]) arm.plate(YELLOW, s * 0.55, 0.12, [[0.12, -0.1], [0.12, 0.9], [-0.55, 1.5], [-1.36, 2.02], [-1.62, 1.94], [-1.62, 1.8], [-0.92, 1.3], [-0.14, 0.75], [-0.12, -0.1]]);
    arm.rod(DARK, [-0.62, 0, 0], [0.62, 0, 0], 0.07, 0.07, 10);
    arm.bar(YELLOW, [-0.5, -0.5, 1.2], [0.5, -0.5, 1.2], 0.2, 0.22);
    arm.rod(STEEL, [0, 0.02, 0.15], [0, -0.42, 1.25], 0.06, 0.06, 8);
    arm.rod(DARK, [0, -0.42, 1.2], [0, -1.15, 1.92], 0.05, 0.05, 8);
    bucket(arm, [0, -1.5, 1.9], YELLOW, 2.6, 1.15, 0.35);
    return body;
}

/** The front loader by itself, to go on the tractor's `Body`: brackets beside the bonnet, arms over the front wheels, and its bucket. */
export function frontLoader(): Part {
    const mount = new Part("Loader_Frame");
    for (const s of [1, -1]) {
        mount.plate(DARK, s * 0.74, 0.1, [[0.75, 0.42], [2.1, 0.45], [2.1, 0.66], [1.2, 0.78], [0.75, 0.78]]);
        mount.bar(DARK, [s * 0.3, 0.85, 0.6], [s * 0.76, 0.85, 0.6], 0.16, 0.2);
        mount.rod(STEEL, [s * 0.83, 1.25, 0.66], [s * 0.83, 1.78, 1.75], 0.045, 0.045, 8);
    }
    const arm = mount.part("Loader_Arm", [0, 2, 0.55]);
    for (const s of [1, -1]) {
        arm.plate(BLUE, s * 0.83, 0.1, [[0.09, -0.08], [0.1, 0.9], [-0.06, 1.98], [-1.55, 3.02], [-1.74, 2.96], [-1.72, 2.86], [-0.3, 1.86], [-0.1, 0.9], [-0.09, -0.08]]);
        arm.rod(STEEL, [s * 0.83, 0.1, 1.7], [s * 0.83, -1.2, 2.88], 0.04, 0.04, 8);
    }
    arm.rod(BLUE, [-0.83, -0.75, 2.35], [0.83, -0.75, 2.35], 0.075, 0.075, 12);
    bucket(arm, [0, -1.65, 2.95], BLUE, 2.4, 0.95, 0.35);
    return mount;
}
