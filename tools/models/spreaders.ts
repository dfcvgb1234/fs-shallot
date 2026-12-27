import { BLACK, DARK, GRANULES, headstock, HOSE, ladder, lights, RUBBER, STAINLESS, STEEL, WHITE } from "./fittings";
import { type Paint, paint, Part, rounded, type V3, wheel } from "./shapes";

/** Twin-disc fertilizer spreaders: two that a tractor carries, and a trailed one that a belt along its floor empties. */

const RED = paint("Red", 0xb8311c);
const RED_DARK = paint("Dark red", 0x8d2415);
const TARP = paint("Tarpaulin", 0x3a4a3f, 0.9);

/** A disc with vanes that throws the fertilizer, about its own middle. */
function disc(body: Part, name: string, at: V3, radius: number): void {
    const part = body.part(name, at);
    part.turned(STAINLESS, [0, 0, 0], "y", [[radius, 0.03], [radius, 0.045], [radius * 0.55, 0], [radius * 0.55, -0.015]], 24, true);
    part.turned(STAINLESS, [0, 0, 0], "y", [[radius * 0.56, -0.015], [radius * 0.56, 0.005]], 18);
    part.turned(DARK, [0, 0, 0], "y", [[0.07, 0], [0.06, 0.07], [0.02, 0.1]], 12);
    for (const [turn, reach] of [[0, 1.12], [Math.PI, 0.98], [Math.PI / 2, 0.86], [-Math.PI / 2, 0.86]] as const) {
        const on = (r: number, skew: number): V3 => [Math.cos(turn + skew) * r, 0.055, Math.sin(turn + skew) * r];
        part.bar(STEEL, on(radius * 0.25, 0.25), on(radius * reach, 0), 0.025, 0.07);
    }
}

interface Mounted {
    drawbar: number;
    /** the hopper: across, front to back, and the heights where its cones start, where they meet the bin, and its rim */
    width: number;
    depth: number;
    heights: readonly [number, number, number];
    discs: { x: number; z: number; radius: number };
    covered: boolean;
}

function mounted({ drawbar, width, depth, heights: [low, mid, high], discs, covered }: Mounted): Part {
    const body = new Part("Body");
    const front = drawbar - 0.42;
    const z = front - depth / 2;
    headstock(body, DARK, drawbar - 0.02, 0.49, 0.82);

    // Two cones side by side under one bin, each over its disc.
    for (const s of [1, -1])
        body.bin(RED, (s * width) / 4, [{ y: low, w: 0.34, d: 0.3, z: discs.z + 0.12 }, { y: low + (mid - low) * 0.35, w: 0.42, d: 0.42, z: discs.z + 0.2 }, { y: mid, w: width / 2 + 0.01, d: depth, z }], 0.03);
    body.bin(RED, 0, [{ y: mid - 0.02, w: width, d: depth, z }, { y: high, w: width + 0.12, d: depth + 0.12, z }], 0.035);
    // A rolled rim, and ribs pressed into the walls.
    const rim = rounded(width + 0.15, depth + 0.15, 0.08, 2);
    rim.forEach(([a, b], i) => {
        const [c, e] = rim[(i + 1) % rim.length]!;
        body.rod(RED_DARK, [a, high, z + b], [c, high, z + e], 0.03, 0.03, 6);
    });
    for (let i = 0; i < 4; i++) {
        const x = ((i - 1.5) / 4) * width;
        body.bar(RED_DARK, [x, mid + 0.02, z - depth / 2 - 0.012], [x * 1.05, high - 0.03, z - depth / 2 - 0.07], 0.06, 0.03);
    }
    // White strips on the back, so that it reads from afar.
    body.box(WHITE, [0, mid + (high - mid) * 0.55, z - depth / 2 - 0.05], [width * 0.5, 0.07, 0.035]);

    // What is in it.
    if (!covered) body.loft(GRANULES, [rounded(width - 0.1, depth - 0.1, 0.05, 2).map(([a, b]): V3 => [a, high - 0.3, z + b]), rounded(width - 0.05, depth - 0.02, 0.05, 2).map(([a, b]): V3 => [a, high - 0.13, z + b]), rounded(width * 0.45, depth * 0.35, 0.05, 2).map(([a, b]): V3 => [a, high + 0.05, z + b])]);
    else {
        // A tarpaulin over bows, rolled up at one side.
        const arch = (k: number, up: number): V3[] => [
            ...Array.from({ length: 9 }, (_, i): V3 => {
                const t = i / 8;
                return [(t - 0.5) * (width + 0.16), high + up + Math.sin(t * Math.PI) * 0.17, z + k];
            }),
            ...Array.from({ length: 9 }, (_, i): V3 => [(0.5 - i / 8) * (width + 0.16), high - 0.03, z + k]),
        ];
        body.loft(TARP, [arch(-(depth + 0.17) / 2, 0), arch((depth + 0.17) / 2, 0)]);
        for (const k of [-0.32, 0, 0.32]) {
            const bow = arch(k * depth, 0.012).slice(0, 9);
            body.pipe(DARK, bow, 0.018, 5);
        }
        body.rod(DARK, [width / 2 + 0.1, high + 0.02, z - depth / 2 - 0.2], [width / 2 + 0.1, high + 0.02, z + depth / 2 + 0.1], 0.045, 0.045, 8);
        body.pipe(STEEL, [[width / 2 + 0.1, high + 0.02, z - depth / 2 - 0.2], [width / 2 + 0.1, high - 0.45, z - depth / 2 - 0.24], [width / 2 + 0.24, high - 0.45, z - depth / 2 - 0.24]], 0.016, 6);
    }

    // The frame under it, on feet when it is set down.
    for (const s of [1, -1]) {
        const x = s * 0.43;
        body.bar(DARK, [x, 0.45, drawbar - 0.15], [x, 0.45, discs.z - 0.1], 0.08, 0.1);
        body.bar(DARK, [x, 0.45, drawbar - 0.2], [x, mid + 0.05, front + 0.03], 0.08, 0.08);
        body.bar(DARK, [x, 0.48, z + 0.05], [s * width * 0.36, mid, z], 0.07, 0.07);
        for (const foot of [drawbar - 0.2, discs.z + 0.1]) {
            body.bar(DARK, [x, 0.45, foot], [x, 0.03, foot], 0.06, 0.06);
            body.box(DARK, [x, 0.02, foot], [0.16, 0.04, 0.16]);
        }
        // Slides that meter each outlet, and their rams.
        body.box(STAINLESS, [(s * width) / 4, low - 0.01, discs.z + 0.12], [0.42, 0.03, 0.4]);
        body.rod(STEEL, [(s * width) / 4, low + 0.05, discs.z + 0.3], [(s * width) / 4, low + 0.2, front - 0.02], 0.02, 0.02, 6);
        // Under the outlets: the gearboxes and the shaft between them.
        body.box(DARK, [s * discs.x, 0.47, discs.z], [0.18, 0.14, 0.2]);
        body.rod(STEEL, [s * discs.x, 0.5, discs.z], [s * discs.x, low - 0.13, discs.z], 0.03, 0.03, 8);
        disc(body, s > 0 ? "Disc_L" : "Disc_R", [s * discs.x, low - 0.13, discs.z], discs.radius);
    }
    body.rod(STEEL, [-discs.x, 0.47, discs.z], [discs.x, 0.47, discs.z], 0.035, 0.035, 8);
    body.rod(BLACK, [0, 0.47, discs.z], [0, 0.6, drawbar - 0.36], 0.05, 0.05, 8);
    // A guard round the back.
    const guard: V3[] = [[-width / 2, 0.52, discs.z + 0.25], [-width / 2 + 0.05, 0.52, discs.z - discs.radius - 0.02], [-width / 4, 0.52, discs.z - discs.radius - 0.2], [width / 4, 0.52, discs.z - discs.radius - 0.2], [width / 2 - 0.05, 0.52, discs.z - discs.radius - 0.02], [width / 2, 0.52, discs.z + 0.25]];
    body.pipe(DARK, guard, 0.025, 6);
    for (const s of [1, -1]) {
        body.rod(DARK, [s * (width / 2), 0.52, discs.z + 0.25], [s * width * 0.47, mid, z - depth * 0.1], 0.022, 0.022, 6);
        body.pipe(HOSE, [[s * 0.2, 1.1, drawbar], [s * 0.25, 0.85, drawbar - 0.25], [s * 0.4, 0.7, front - 0.2]], 0.014, 5);
    }
    lights(body, width * 0.98, mid - 0.13, discs.z - discs.radius - 0.1);
    for (const s of [1, -1]) body.bar(DARK, [s * width * 0.3, mid - 0.13, discs.z - discs.radius - 0.06], [s * width * 0.3, mid + 0.04, z - depth / 2 + 0.03], 0.04, 0.04);
    body.part("Hitch", [0, 0.49, drawbar]);
    return body;
}

export const smallSpreader = (): Part =>
    mounted({ drawbar: 1.2, width: 1.9, depth: 1.1, heights: [0.86, 1.2, 1.55], discs: { x: 0.475, z: -0.33, radius: 0.3 }, covered: false });

export const mediumSpreader = (): Part =>
    mounted({ drawbar: 1.45, width: 2.75, depth: 1.5, heights: [0.9, 1.5, 2.2], discs: { x: 0.6875, z: -0.5, radius: 0.4 }, covered: true });

/** A long bin on two large wheels; a belt carries the fertilizer back to the discs. */
export function largeSpreader(): Part {
    const body = new Part("Body");
    const [front, back] = [2.35, -2.35];
    const middle = 0;
    // The bin narrows to the belt.
    body.bin(RED, 0, [{ y: 1.22, w: 0.8, d: back * -2 - 0.35, z: middle }, { y: 1.35, w: 0.85, d: 4.4, z: middle }, { y: 2.2, w: 2.35, d: 4.7, z: middle }, { y: 2.75, w: 2.5, d: 4.75, z: middle }], 0.04);
    for (const s of [1, -1]) {
        for (let i = 0; i <= 6; i++) {
            const z = front - 0.12 - (i * (front - back - 0.24)) / 6;
            body.bar(RED_DARK, [s * 1.2, 2.2, z], [s * 1.275, 2.76, z], 0.05, 0.07);
            body.bar(RED_DARK, [s * 0.45, 1.36, z], [s * 1.2, 2.21, z], 0.05, 0.07);
        }
        body.rod(RED_DARK, [s * 1.26, 2.76, back - 0.03], [s * 1.26, 2.76, front + 0.03], 0.045, 0.045, 8);
        body.box(WHITE, [s * 1.255, 2.48, 0], [0.03, 0.08, 2.4]);
        // Chassis.
        body.bar(DARK, [s * 0.5, 1.12, back - 0.35], [s * 0.5, 1.12, front - 0.1], 0.1, 0.2);
        body.bar(DARK, [s * 0.5, 1.1, front - 0.15], [s * 0.12, 0.62, 3.55], 0.1, 0.16);
        // Mudguards.
        const arc = Array.from({ length: 9 }, (_, i) => {
            const a = ((i / 8) * 1.5 - 0.75) * 1.05;
            return [0.95 + Math.cos(a) * 1.05, -0.55 + Math.sin(a) * 1.05] as const;
        });
        body.plate(BLACK, s * 1.12, 0.52, [...arc, ...arc.map(([y, z]) => [0.95 + (y - 0.95) * 0.965, -0.55 + (z + 0.55) * 0.965] as const).reverse()]);
        body.bar(DARK, [s * 0.5, 1.15, -0.55], [s * 1.1, 1.98, -0.55], 0.05, 0.05);
    }
    for (const z of [front + 0.02, back - 0.02]) body.rod(RED_DARK, [-1.26, 2.76, z], [1.26, 2.76, z], 0.045, 0.045, 8);
    for (const z of [front - 0.3, 0.6, -0.55, back + 0.1]) body.bar(DARK, [-0.5, 1.08, z], [0.5, 1.08, z], 0.1, 0.12);
    body.rod(DARK, [-1.02, 0.95, -0.55], [1.02, 0.95, -0.55], 0.075, 0.075, 10);
    for (const s of [1, -1]) body.bar(DARK, [s * 0.5, 1.05, -0.55], [s * 0.5, 0.9, -0.55], 0.18, 0.3);
    // The belt under the bin, over its rollers.
    body.box(RUBBER, [0, 1.17, -0.1], [0.78, 0.05, 5.0]);
    body.rod(STEEL, [-0.45, 1.13, back - 0.25], [0.45, 1.13, back - 0.25], 0.08, 0.08, 12);
    body.rod(STEEL, [-0.45, 1.13, front - 0.05], [0.45, 1.13, front - 0.05], 0.08, 0.08, 12);
    // Drawbar, jack and shaft.
    body.bar(DARK, [0, 0.62, 3.45], [0, 0.5, 4.02], 0.16, 0.14);
    body.turned(STEEL, [0, 0.49, 4.1], "y", [[0.05, -0.035], [0.1, -0.035], [0.1, 0.035], [0.05, 0.035]], 14, true);
    body.rod(BLACK, [0, 0.95, 2.4], [0, 0.72, 3.95], 0.055, 0.055, 10);
    body.rod(STEEL, [0.3, 0.12, 3.1], [0.3, 0.95, 3.1], 0.04, 0.04, 8);
    body.box(STEEL, [0.3, 0.1, 3.1], [0.2, 0.03, 0.2]);
    for (const s of [1, -1]) body.pipe(HOSE, [[s * 0.1, 0.95, 4.0], [s * 0.12, 0.8, 3.5], [s * 0.3, 1.2, 2.6]], 0.016, 5);
    // The tarpaulin, on bows, over the front two thirds; the rest shows the load.
    const arch = (z: number, up = 0): V3[] => [
        ...Array.from({ length: 9 }, (_, i): V3 => [(i / 8 - 0.5) * 2.56, 2.78 + up + Math.sin((i / 8) * Math.PI) * 0.26, z]),
        ...Array.from({ length: 9 }, (_, i): V3 => [(0.5 - i / 8) * 2.56, 2.75, z]),
    ];
    body.loft(TARP, [arch(back - 0.04), arch(front + 0.04)]);
    for (let i = 0; i <= 5; i++) body.pipe(DARK, arch(back + 0.05 + (i * (front - back - 0.1)) / 5, 0.012).slice(0, 9), 0.02, 5);
    // A ladder and a window to see the load by.
    ladder(body, STEEL, [0.55, 1.05, front + 0.35], [0.55, 2.7, front + 0.1], [0.42, 0, 0], 5);
    body.box(BLACK, [-0.35, 2.45, front + 0.045], [0.5, 0.3, 0.03]);
    // The spreading unit: a chute onto two discs, under a hood.
    body.loft(STAINLESS, [rounded(0.9, 0.34, 0.03, 1).map(([a, b]): V3 => [a, 1.28, back - 0.24 + b]), rounded(1.0, 0.3, 0.03, 1).map(([a, b]): V3 => [a, 0.92, back - 0.42 + b])]);
    for (const s of [1, -1]) {
        body.bar(DARK, [s * 0.5, 1.1, back - 0.3], [s * 0.5, 0.62, back - 0.45], 0.07, 0.1);
        body.box(DARK, [s * 0.5, 0.6, back - 0.55], [0.2, 0.14, 0.24]);
        body.rod(STEEL, [s * 0.5, 0.62, back - 0.6], [s * 0.5, 0.8, back - 0.6], 0.035, 0.035, 8);
        body.bar(RED_DARK, [s * 0.5, 1.18, back - 0.3], [s * 1.18, 1.18, back - 0.36], 0.08, 0.1);
        body.pipe(DARK, [[s * 1.15, 1.15, back - 0.36], [s * 1.15, 0.72, back - 0.6], [s * 1.0, 0.72, back - 1.05], [0, 0.72, back - 1.15]], 0.025, 6);
        disc(body, s > 0 ? "Disc_L" : "Disc_R", [s * 0.5, 0.8, back - 0.6], 0.42);
    }
    body.bar(DARK, [-0.5, 0.6, back - 0.55], [0.5, 0.6, back - 0.55], 0.08, 0.08);
    lights(body, 2.4, 1.3, back - 0.45);
    for (const s of [1, -1])
        wheel(body.part(s > 0 ? "Wheel_L" : "Wheel_R", [s * 1.12, 0.95, -0.55]), s as 1 | -1, { radius: 0.95, width: 0.5, rim: 0.52, tyre: RUBBER, disc: WHITE, hub: DARK });
    body.part("Hitch", [0, 0.49, 4.1]);
    return body;
}
