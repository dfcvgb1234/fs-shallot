import { AMBER, BLACK, DARK, GLASS, headstock, HOSE, ladder, LAMP, lights, RUBBER, STAINLESS, STEEL, TANK, truss, WHITE } from "./fittings";
import { type Paint, paint, Part, rounded, type V3, wheel } from "./shapes";

/** Field sprayers with booms: one that a tractor carries, a trailed one, and one that drives itself. */

const GREEN = paint("Green", 0x2f6b45);
const GREEN_DARK = paint("Dark green", 0x204a31);
const CLEAR_WATER = paint("Water tank", 0x3f7fa8, 0.45);

/** A plastic tank lying along z: rounded across, and drawn in at its ends. */
function tank(part: Part, color: Paint, [x, y, z]: V3, [w, h, d]: V3, corner = 0.3, end = 0.22): void {
    const ring = (dz: number, k: number): V3[] => rounded(w * k, h * k, Math.min(corner, (Math.min(w, h) * k) / 2 - 0.01), 4).map(([a, b]) => [x + a, y + b, z + dz]);
    part.loft(color, [ring(-d / 2, 0.72), ring(-d / 2 + end * 0.3, 0.88), ring(-d / 2 + end, 1), ring(d / 2 - end, 1), ring(d / 2 - end * 0.3, 0.88), ring(d / 2, 0.72)]);
}

/** Straps over a tank, a lid with a hinge, and a gauge on its front. */
function tankFittings(part: Part, [x, y, z]: V3, [w, h, d]: V3, straps: readonly number[]): void {
    for (const dz of straps) {
        const ring = rounded(w + 0.03, h + 0.03, 0.31, 4).map(([a, b]): V3 => [x + a, y + b, z + dz]);
        ring.forEach((p, i) => part.bar(DARK, p, ring[(i + 1) % ring.length]!, 0.06, 0.015));
    }
    part.turned(BLACK, [x, y + h / 2 - 0.02, z + d * 0.12], "y", [[0.27, 0], [0.27, 0.07], [0.22, 0.12], [0.05, 0.14]], 18);
    part.rod(STAINLESS, [x + w * 0.3, y - h * 0.4, z + d / 2 - 0.02], [x + w * 0.3, y + h * 0.36, z + d / 2 - 0.02], 0.018, 0.018, 6);
}

/** Pump, valves, filter and the hopper that chemicals are poured into. */
function plumbing(part: Part, [x, y, z]: V3): void {
    part.box(DARK, [x, y, z], [0.34, 0.32, 0.4]);
    for (const k of [-0.12, 0, 0.12]) part.rod(STEEL, [x + 0.17, y + 0.06, z + k], [x + 0.25, y + 0.06, z + k], 0.045, 0.045, 8);
}
function inductionHopper(part: Part, [x, y, z]: V3): void {
    part.turned(STAINLESS, [x, y, z], "y", [[0.05, -0.34], [0.07, -0.26], [0.21, -0.02], [0.21, 0.08]], 16);
    part.turned(BLACK, [x, y, z], "y", [[0.225, 0.08], [0.225, 0.11], [0.05, 0.13]], 16);
    part.pipe(HOSE, [[x, y - 0.34, z], [x - Math.sign(x) * 0.15, y - 0.42, z - 0.15], [x - Math.sign(x) * 0.45, y - 0.35, z - 0.35]], 0.028, 6);
}

/** Sections of a boom that folds forward along the machine: each doubles back on the one before, `GAP` further out. */
const GAP = 0.2;
/** Left is +x. Drawn folded, the first section runs forward from its hinge. */
function forwardBoom(frame: Part, side: 1 | -1, at: V3, sections: readonly number[], heights: readonly number[], color: Paint): void {
    const names = ["", "_Mid", "_Tip"];
    let part = frame.part(`Boom_${side > 0 ? "L" : "R"}`, at);
    let x = 0;
    let way = 1;
    for (const [i, length] of sections.entries()) {
        if (i > 0) {
            // The pin is halfway between the two, at the far end of the one before.
            part = part.part(`Boom_${side > 0 ? "L" : "R"}${names[i]}`, [x + (side * GAP) / 2, 0, -way * sections[i - 1]!]);
            x = (side * GAP) / 2;
            part.rod(STEEL, [0, -0.3 * heights[i]!, 0], [0, 0.6 * heights[i]!, 0], 0.035, 0.035, 8);
        }
        truss(part, { from: [x, 0, 0], along: [0, 0, way], down: [0, -1, 0], length, height: [heights[i]!, heights[i + 1]!], color });
        way = -way;
    }
}

/** The middle of the boom and the frame it rides up and down on. */
function centerFrame(frame: Part, half: number, height: number, color: Paint): void {
    truss(frame, { from: [-half, 0, 0], along: [1, 0, 0], down: [0, -1, 0], length: 2 * half, height: [height, height], color });
    for (const s of [1, -1]) {
        frame.bar(color, [s * 0.38, -height / 2, 0.06], [s * 0.38, height / 2 + 0.35, 0.06], 0.08, 0.08);
        frame.rod(STEEL, [s * half, -height * 0.6, 0], [s * half, height * 0.75, 0], 0.045, 0.045, 10);
        frame.rod(STEEL, [s * 0.3, height * 0.4, -0.03], [s * (half - 0.08), height * 0.4, -0.03], 0.03, 0.03, 8);
    }
    frame.bar(color, [-0.38, height / 2 + 0.33, 0.06], [0.38, height / 2 + 0.33, 0.06], 0.08, 0.08);
}

/** Carried on a tractor's arms. Its boom folds up in two on each side, as the wings of the soil tools do. */
export function smallSprayer(): Part {
    const body = new Part("Body");
    const drawbar = 1.35;
    headstock(body, GREEN, drawbar - 0.02);
    const at: V3 = [0, 1.18, 0.42];
    const size: V3 = [1.65, 1.0, 0.92];
    tank(body, TANK, at, size, 0.3, 0.2);
    tankFittings(body, at, size, []);
    // Broad at the back: straps run front to back over it.
    for (const s of [1, -1]) {
        body.pipe(DARK, [[s * 0.5, 0.66, 0.9], [s * 0.5, 1.6, 0.8], [s * 0.5, 1.71, 0.65], [s * 0.5, 1.71, 0.2], [s * 0.5, 1.6, 0.04], [s * 0.5, 0.66, -0.06]], 0.02, 5);
        body.bar(GREEN, [s * 0.43, 0.6, drawbar - 0.15], [s * 0.43, 0.6, -0.25], 0.09, 0.12);
        body.bar(GREEN, [s * 0.43, 0.6, -0.2], [s * 0.43, 1.75, -0.2], 0.09, 0.09);
        for (const z of [drawbar - 0.3, -0.2]) {
            body.bar(GREEN, [s * 0.43, 0.55, z], [s * 0.55, 0.03, z], 0.06, 0.06);
            body.box(DARK, [s * 0.55, 0.02, z], [0.16, 0.04, 0.16]);
        }
    }
    body.bar(GREEN, [-0.43, 1.73, -0.2], [0.43, 1.73, -0.2], 0.08, 0.08);
    body.box(GREEN, [0, 0.62, 0.4], [1.3, 0.06, 0.95]);
    tank(body, CLEAR_WATER, [-0.72, 0.62, 0.55], [0.32, 0.36, 0.6], 0.1, 0.08);
    plumbing(body, [0, 0.42, 0.72]);
    inductionHopper(body, [0.86, 0.85, 0.72]);
    body.pipe(HOSE, [[0.1, 0.4, 0.55], [0.3, 0.45, 0.1], [0.2, 0.7, -0.2], [0.1, 0.8, -0.36]], 0.022, 6);
    body.pipe(HOSE, [[-0.1, 0.4, 0.55], [-0.3, 0.5, 0.1], [-0.2, 0.85, -0.22], [-0.1, 0.92, -0.36]], 0.022, 6);
    // The middle of the boom; the wings are hinged at its ends.
    const [half, y, z, length] = [1.2, 0.72, -0.42, 2.38];
    truss(body, { from: [-half + 0.06, y, z], along: [1, 0, 0], down: [0, -1, 0], length: 2 * half - 0.12, height: [0.3, 0.3], color: GREEN, first: 0.19 });
    for (const s of [1, -1]) body.bar(GREEN, [s * 0.43, y, z], [s * 0.43, y, -0.2], 0.08, 0.2);
    lights(body, 1.7, 1.2, z + 0.12);
    for (const s of [1, -1]) {
        const wing = body.part(s > 0 ? "Wing_L" : "Wing_R", [s * half, y, z]);
        // Upright, what will be its underside faces out.
        truss(wing, { from: [0, 0.04, 0], along: [0, 1, 0], down: [s, 0, 0], length: length - 0.06, height: [0.3, 0.24], color: GREEN });
        wing.rod(STEEL, [0, 0, -0.07], [0, 0, 0.07], 0.06, 0.06, 10);
        // Over onto the inside of the first; its underside faces in until it is turned out again.
        const outer = wing.part(s > 0 ? "Wing_L_Outer" : "Wing_R_Outer", [-s * 0.19, length, 0]);
        truss(outer, { from: [-s * 0.19, -0.05, 0], along: [0, -1, 0], down: [-s, 0, 0], length: length - 0.05, height: [0.24, 0.16], color: GREEN_DARK });
        outer.rod(STEEL, [0, 0, -0.06], [0, 0, 0.06], 0.05, 0.05, 10);
        outer.bar(STEEL, [0, 0, 0], [-s * 0.19, -0.06, 0], 0.05, 0.05);
    }
    body.part("Hitch", [0, 0.49, drawbar]);
    return body;
}

export function mediumSprayer(): Part {
    const body = new Part("Body");
    const drawbar = 4.35;
    const axle = -0.95;
    const at: V3 = [0, 1.78, 0.05];
    const size: V3 = [1.75, 1.5, 3.9];
    tank(body, TANK, at, size, 0.42, 0.35);
    tankFittings(body, at, size, [-1.1, 1.1]);
    for (const s of [1, -1]) {
        body.bar(GREEN, [s * 0.42, 0.95, -2.35], [s * 0.42, 0.95, 2.1], 0.1, 0.2);
        body.bar(GREEN, [s * 0.42, 0.93, 2.05], [s * 0.08, 0.6, 3.75], 0.1, 0.18);
        body.box(WHITE, [s * 0.885, 1.95, 0.1], [0.02, 0.1, 1.7]);
        // Struts from the frame to the mast at the back.
        body.bar(GREEN, [s * 0.42, 0.95, -2.3], [s * 0.42, 2.75, -2.3], 0.1, 0.1);
        body.bar(GREEN, [s * 0.42, 2.5, -2.3], [s * 0.42, 1.05, -1.6], 0.07, 0.07);
        const arc = Array.from({ length: 9 }, (_, i) => {
            const a = ((i / 8) * 1.5 - 0.75) * 0.9;
            return [0.92 + Math.cos(a) * 1.0, axle + Math.sin(a) * 1.0] as const;
        });
        body.plate(BLACK, s * 1.08, 0.38, [...arc, ...arc.map(([y, z]) => [0.92 + (y - 0.92) * 0.965, axle + (z - axle) * 0.965] as const).reverse()]);
    }
    for (const z of [-2.3, -0.4, 1, 2]) body.bar(GREEN, [-0.42, 0.93, z], [0.42, 0.93, z], 0.1, 0.12);
    body.bar(GREEN, [-0.42, 2.73, -2.3], [0.42, 2.73, -2.3], 0.1, 0.1);
    body.rod(DARK, [-1, 0.92, axle], [1, 0.92, axle], 0.07, 0.07, 10);
    body.bar(GREEN, [0, 0.62, 3.65], [0, 0.5, 4.27], 0.16, 0.14);
    body.turned(STEEL, [0, 0.49, drawbar], "y", [[0.05, -0.035], [0.1, -0.035], [0.1, 0.035], [0.05, 0.035]], 14, true);
    body.rod(BLACK, [0, 0.95, 2.35], [0, 0.72, 4.2], 0.05, 0.05, 10);
    body.rod(STEEL, [-0.32, 0.12, 3], [-0.32, 0.95, 3], 0.04, 0.04, 8);
    body.box(STEEL, [-0.32, 0.1, 3], [0.2, 0.03, 0.2]);
    // Where the sprayer is filled and set: on the left at the front, by a platform with a rail.
    tank(body, CLEAR_WATER, [0, 1.42, 2.4], [1.1, 0.72, 0.55], 0.15, 0.1);
    plumbing(body, [0, 0.72, 2.0]);
    inductionHopper(body, [0.85, 1.15, 2.35]);
    body.box(GREEN_DARK, [0.72, 1.2, 1.98], [0.16, 0.6, 0.12]);
    for (const [y, z] of [[1.3, 1.98], [1.12, 1.98]] as const) body.rod(STAINLESS, [0.8, y, z], [0.88, y, z], 0.05, 0.05, 8);
    body.box(STEEL, [-0.2, 1.95, 2.35], [1.15, 0.04, 0.6]);
    ladder(body, STEEL, [-0.95, 0.6, 2.35], [-0.78, 1.93, 2.35], [0, 0, 0.42], 4);
    body.pipe(STEEL, [[-0.76, 1.95, 2.64], [-0.76, 2.75, 2.64], [0.36, 2.75, 2.64], [0.36, 1.95, 2.64]], 0.02, 6);
    for (const s of [1, -1]) {
        body.pipe(HOSE, [[s * 0.1, 0.95, 4.2], [s * 0.12, 0.8, 3.7], [s * 0.25, 1.05, 2.8]], 0.016, 5);
        body.pipe(HOSE, [[s * 0.15, 0.7, 1.85], [s * 0.25, 0.75, 0], [s * 0.25, 0.8, -2.2], [s * 0.15, 1.5, -2.45], [s * 0.15, 1.95, -2.6]], 0.024, 6);
        wheel(body.part(s > 0 ? "Wheel_L" : "Wheel_R", [s * 1.0, 0.92, axle]), s as 1 | -1, { radius: 0.92, width: 0.36, rim: 0.56, tyre: RUBBER, disc: WHITE, hub: DARK });
    }
    lights(body, 1.7, 1.15, -2.42);
    // Folded forward along the tank, over the wheels.
    const frame = body.part("Boom_Frame", [0, 2.35, -2.72]);
    centerFrame(frame, 1.2, 0.5, GREEN);
    for (const s of [1, -1] as const) forwardBoom(frame, s, [s * 1.2, 0, 0], [5.4, 5.4], [0.5, 0.38, 0.2], GREEN);
    // Rests that hold it on the road.
    for (const s of [1, -1]) body.bar(DARK, [s * 0.8, 2.02, 1.75], [s * 1.5, 2.02, 1.75], 0.06, 0.06);
    body.part("Hitch", [0, 0.49, drawbar]);
    return body;
}

/** Stands high over the crop on four legs, its cab in front of the tank and the engine behind it. */
export function largeSprayer(): Part {
    const body = new Part("Body");
    const axles = 1.95;
    const [r, track] = [0.98, 1.12];
    for (const s of [1, -1]) {
        body.bar(GREEN, [s * 0.45, 1.42, -3.35], [s * 0.45, 1.42, 3.2], 0.12, 0.24);
        for (const z of [axles, -axles]) {
            // Legs come down on the inside of the wheels, with a motor in each hub.
            body.bar(DARK, [s * 0.45, 1.5, z], [s * 0.82, 1.5, z], 0.2, 0.2);
            body.bar(DARK, [s * 0.82, 1.55, z], [s * 0.84, r, z], 0.16, 0.22);
            body.rod(DARK, [s * 0.76, r, z], [s * 1.05, r, z], 0.15, 0.15, 14);
            body.rod(STEEL, [s * 0.66, 1.1, z + 0.18], [s * 0.66, 1.62, z + 0.18], 0.05, 0.05, 8);
        }
        const guard = (z0: number) =>
            Array.from({ length: 8 }, (_, i) => {
                const a = ((i / 7) * 1.3 - 0.65) * 0.85;
                return [r + Math.cos(a) * 1.05, z0 + Math.sin(a) * 1.05] as const;
            });
        for (const z of [axles, -axles]) {
            const arc = guard(z);
            body.plate(BLACK, s * track, 0.42, [...arc, ...arc.map(([y, k]) => [r + (y - r) * 0.965, z + (k - z) * 0.965] as const).reverse()]);
        }
    }
    for (const z of [3.1, 1.2, 0, -1.2, -3.3]) body.bar(GREEN, [-0.45, 1.4, z], [0.45, 1.4, z], 0.12, 0.18);
    // The tank between the axles.
    const at: V3 = [0, 2.28, 0.0];
    const size: V3 = [1.72, 1.42, 2.5];
    tank(body, TANK, at, size, 0.4, 0.3);
    tankFittings(body, at, size, [-0.72, 0.72]);
    for (const s of [1, -1]) body.box(WHITE, [s * 0.865, 2.5, 0], [0.02, 0.1, 1.1]);
    // The engine under a hood that falls away to the back.
    const hood = (z: number, w: number, top: number): V3[] => rounded(w, top - 1.55, 0.14, 3).map(([a, b]) => [a, (top + 1.55) / 2 + b, z]);
    body.loft(GREEN, [hood(-3.2, 1.35, 2.5), hood(-2.95, 1.5, 2.72), hood(-1.35, 1.55, 2.9)]);
    for (const s of [1, -1]) {
        for (let i = 0; i < 5; i++) body.box(BLACK, [s * 0.765, 2.02 + i * 0.11, -2.2], [0.03, 0.05, 1.05]);
        body.box(GREEN_DARK, [s * 0.76, 1.78, -2.2], [0.04, 0.12, 1.5]);
    }
    for (let i = 0; i < 5; i++) body.box(BLACK, [0, 1.95 + i * 0.1, -3.2], [0.95, 0.05, 0.03]);
    body.rod(STAINLESS, [-0.5, 2.8, -1.6], [-0.5, 3.45, -1.6], 0.06, 0.06, 10);
    body.rod(BLACK, [0.45, 2.8, -1.65], [0.45, 3.15, -1.65], 0.13, 0.13, 12);

    // The cab: a rounded glasshouse between its posts, on a nose.
    const [floor, roof] = [1.75, 3.42];
    const nose = (z: number, w: number, low: number, top: number): V3[] => rounded(w, top - low, 0.12, 3).map(([a, b]) => [a, (top + low) / 2 + b, z]);
    body.loft(GREEN, [nose(1.45, 1.5, 1.5, 1.95), nose(3.35, 1.45, 1.5, 1.95), nose(3.62, 1.2, 1.58, 1.88)]);
    const pane = (y: number, w: number, z0: number, z1: number): V3[] => rounded(w, z1 - z0, 0.16, 3).map(([a, b]) => [a, y, (z0 + z1) / 2 + b]);
    body.loft(GLASS, [pane(floor + 0.12, 1.44, 1.52, 3.4), pane(2.45, 1.54, 1.5, 3.56), pane(roof - 0.1, 1.42, 1.55, 3.22)]);
    const posts: [V3, V3, V3][] = [1, -1].flatMap((s): [V3, V3, V3][] => [
        [[s * 0.67, floor + 0.1, 3.35], [s * 0.72, 2.45, 3.5], [s * 0.66, roof - 0.08, 3.16]],
        [[s * 0.73, floor + 0.1, 2.35], [s * 0.785, 2.45, 2.35], [s * 0.72, roof - 0.08, 2.3]],
        [[s * 0.69, floor + 0.1, 1.56], [s * 0.74, 2.45, 1.55], [s * 0.68, roof - 0.08, 1.6]],
    ]);
    for (const [a, b, c] of posts) body.pipe(BLACK, [a, b, c], 0.035, 6);
    body.loft(GREEN, [pane(roof - 0.1, 1.5, 1.45, 3.34), pane(roof + 0.02, 1.56, 1.42, 3.42), pane(roof + 0.12, 1.3, 1.58, 3.22)]);
    for (const s of [1, -1]) {
        body.box(LAMP, [s * 0.5, roof + 0.0, 3.42], [0.24, 0.1, 0.05]);
        body.box(LAMP, [s * 0.42, 1.73, 3.62], [0.26, 0.12, 0.05]);
        // Mirrors on arms.
        body.pipe(BLACK, [[s * 0.72, 3.0, 3.3], [s * 1.12, 3.02, 3.5]], 0.018, 5);
        body.box(BLACK, [s * 1.14, 2.88, 3.5], [0.2, 0.36, 0.05]);
        body.rod(AMBER, [s * 0.55, roof + 0.08, 1.75], [s * 0.55, roof + 0.24, 1.75], 0.06, 0.05, 10);
        body.pipe(HOSE, [[s * 0.2, 1.3, 0.9], [s * 0.25, 1.28, -1], [s * 0.25, 1.35, -3.3], [s * 0.15, 1.9, -3.55]], 0.026, 6);
    }
    // Steps up to the door on the left, between the front wheel and the boom.
    ladder(body, STEEL, [1.02, 0.5, 0.62], [0.95, 1.7, 0.72], [0, 0, 0.42], 5);
    body.box(STEEL, [0.86, 1.72, 1.05], [0.3, 0.04, 0.8]);
    inductionHopper(body, [-0.95, 1.35, 0.6]);
    tank(body, CLEAR_WATER, [-0.72, 1.3, -0.35], [0.4, 0.42, 1.1], 0.12, 0.1);
    plumbing(body, [0, 1.18, -0.8]);
    // The mast that the boom rides on.
    for (const s of [1, -1]) {
        body.bar(GREEN, [s * 0.38, 1.0, -3.5], [s * 0.38, 2.85, -3.5], 0.1, 0.1);
        body.bar(GREEN, [s * 0.45, 1.45, -3.25], [s * 0.38, 1.45, -3.5], 0.1, 0.14);
        body.bar(GREEN, [s * 0.45, 2.3, -3.15], [s * 0.38, 2.6, -3.5], 0.08, 0.08);
        body.bar(DARK, [s * 0.8, 2.12, 0.95], [s * 1.62, 2.12, 0.95], 0.06, 0.06);
    }
    lights(body, 1.7, 1.2, -3.6);
    const half = 1.2;
    const frame = body.part("Boom_Frame", [0, 2.5, -3.72]);
    centerFrame(frame, half, 0.56, GREEN);
    for (const s of [1, -1] as const) {
        forwardBoom(frame, s, [s * half, 0, 0], [5.6, 5.6, 5.55], [0.56, 0.44, 0.3, 0.16], GREEN);
        for (const [name, z] of [["Front", axles], ["Rear", -axles]] as const)
            wheel(body.part(`Wheel_${name}_${s > 0 ? "L" : "R"}`, [s * track, r, z]), s, { radius: r, width: 0.38, rim: 0.6, tyre: RUBBER, disc: WHITE, hub: DARK, lugs: 18 });
    }
    return body;
}
