import { AMBER, BLACK, DARK, GLASS, HOSE, LAMP, ladder, lights, RED_LIGHT, RUBBER, STAINLESS, STEEL, WHITE } from "./fittings";
import { paint, type Paint, Part, rounded, type V3, wheel } from "./shapes";

/** Semi-trucks, and the trailers that rest on the plate over their rear axles (sizes: `src/vehicles/semis.ts`). */

const RED = paint("Truck red", 0xb82119);
const BLUE = paint("Truck blue", 0x1c4a9c);
const GREEN = paint("Trailer green", 0x216b38);
const ALUMINIUM = paint("Aluminium", 0xa3a9ac, 0.45, 0.25);
const CANVAS = paint("Box white", 0xe6e6de, 0.6);
const STRIPE = paint("Stripe", 0x2f6f9e);
const INSIDE = paint("Bed floor", 0x565c60, 0.8);

/** Heights of the plate and of the trailers' floors, and the wheels' radius. */
const PLATE = 1.15;
const FLOOR = 1.27;
const WHEEL = 0.5;

function pair(body: Part, name: string, z: number, twin = false): void {
    for (const s of [1, -1] as const) {
        const at: V3 = [s * (twin ? 0.95 : 1.05), WHEEL, z];
        wheel(body.part(`Wheel_${name}_${s > 0 ? "L" : "R"}`, at), s, { radius: WHEEL, width: twin ? 0.55 : 0.34, rim: 0.29, tyre: RUBBER, disc: STEEL, hub: DARK, lugs: 14 });
    }
    body.bar(DARK, [-0.9, WHEEL, z], [0.9, WHEEL, z], 0.13, 0.13);
}

interface Truck {
    color: Paint;
    length: number;
    front: number;
    rear: readonly number[];
    /** z of the plate, and of the back of the cab */
    plate: number;
    cab: number;
    /** height of the cab's roof, and of the deflector on it */
    roof: number;
    top: number;
}

function semiTruck({ color, length, front, rear, plate, cab, roof, top }: Truck): Part {
    const body = new Part("Body");
    const [nose, tail] = [length / 2, -length / 2];
    for (const s of [1, -1]) body.bar(DARK, [s * 0.42, 0.86, tail + 0.05], [s * 0.42, 0.86, nose - 0.5], 0.1, 0.24);
    for (const z of [tail + 0.1, cab - 0.3, ...rear]) body.bar(DARK, [-0.42, 0.86, z], [0.42, 0.86, z], 0.12, 0.18);

    // The cab: a side outline with a raked windscreen, on the wheel arches.
    const half = 1.2;
    const side: [number, number][] = [[1.0, cab], [roof - 0.08, cab], [roof, cab + 0.12], [roof, nose - 0.55], [roof - 0.14, nose - 0.36], [1.85, nose - 0.06], [1.0, nose - 0.03]];
    body.plate(color, 0, half * 2, side);
    body.box(color, [0, 0.7, nose - 0.2], [half * 2, 0.62, 0.38]);
    for (const s of [1, -1]) {
        // Ahead of the front wheel and behind it, with an arch over it.
        body.box(color, [s * 1.0, 0.78, front + 0.72], [0.42, 0.46, 0.24]);
        body.box(BLACK, [s * 1.0, 0.75, front - 0.72], [0.4, 0.5, 0.2]);
        body.box(BLACK, [s * (half - 0.05), 1.06, front], [0.16, 0.1, 1.3]);
    }
    // Windscreen, side windows, grille, bumper and lamps.
    const glass = (y: number): number => nose - 0.06 + ((y - 1.85) / (roof - 0.14 - 1.85)) * -0.3;
    const pane = (y0: number, y1: number, out: number): [number, number][] => [[y0, glass(y0) - 0.03], [y0, glass(y0) + out], [y1, glass(y1) + out], [y1, glass(y1) - 0.03]];
    body.plate(GLASS, 0, half * 2 - 0.22, pane(1.92, Math.min(roof - 0.2, 2.75), 0.02));
    for (const s of [1, -1]) {
        const x = s * (half + 0.006);
        const high = Math.min(roof - 0.28, 2.65);
        body.plate(GLASS, x, 0.02, [[1.95, nose - 1.25], [high, nose - 1.25], [high, nose - 0.55], [1.95, nose - 0.32]]);
        body.box(DARK, [x, 1.75, nose - 1.15], [0.03, 0.04, 0.2]);
        for (const z of [nose - 0.27, nose - 1.35]) body.box(DARK, [x, 1.5, z], [0.012, 0.95, 0.018]);
        // Mirrors.
        body.bar(BLACK, [s * half, 2.5, nose - 0.4], [s * (half + 0.1), 2.5, nose - 0.3], 0.04, 0.04);
        body.box(BLACK, [s * (half + 0.12), 2.25, nose - 0.28], [0.16, 0.5, 0.1]);
        // Lamps, and steps up to the doors.
        body.box(LAMP, [s * 0.92, 0.78, nose + 0.0], [0.36, 0.18, 0.04]);
        body.box(AMBER, [s * 1.14, 0.78, nose - 0.02], [0.08, 0.16, 0.06]);
        for (const y of [0.5, 0.8]) body.box(STEEL, [s * 1.12, y, front - 0.72], [0.2, 0.04, 0.24]);
    }
    body.box(BLACK, [0, 1.42, nose - 0.02], [1.7, 0.56, 0.05]);
    for (const y of [1.25, 1.38, 1.51, 1.64]) body.box(STEEL, [0, y, nose + 0.012], [1.6, 0.035, 0.03]);
    body.box(BLACK, [0, 0.5, nose - 0.16], [half * 2, 0.2, 0.34]);
    // What leads the wind over the trailer.
    if (top > roof) body.loft(color, [ring(1.05, roof - 0.02, roof + 0.05, nose - 0.7), ring(1.1, roof - 0.02, top, cab + 0.08)]);
    for (const s of [-0.7, 0, 0.7]) body.box(AMBER, [s, roof + 0.03, nose - 0.62], [0.14, 0.06, 0.08]);

    // Tanks between the axles, the exhaust, and the hoses to the trailer.
    const [from, to] = [cab + 0.35 > front - 0.9 ? front - 0.92 : cab + 0.35, rear[0]! + 0.72];
    if (from - to > 0.5)
        for (const s of [1, -1]) {
            const z = (from + to) / 2;
            const ends = [from - 0.04, to + 0.04];
            body.loft(s > 0 ? STAINLESS : DARK, ends.map((at) => rounded(0.55, 0.52, 0.16).map(([x, y]): V3 => [s * 0.86 + x, 0.72 + y, at])));
            for (const dz of [-0.25, 0.25]) if (from - to > 0.9) body.box(BLACK, [s * 0.86, 0.72, z + dz], [0.57, 0.55, 0.05]);
        }
    body.rod(STAINLESS, [-0.95, 1.0, cab - 0.1], [-0.95, roof + 0.15, cab - 0.1], 0.07, 0.07, 12);
    for (const [i, color] of [RED_LIGHT, STRIPE, BLACK].entries()) body.pipe(color === BLACK ? HOSE : color, [[0.2 - i * 0.2, 1.75, cab - 0.02], [0.2 - i * 0.2, 1.45, cab - 0.22], [0.15 - i * 0.15, 1.05, cab - 0.3]], 0.022);

    pair(body, "Front", front);
    rear.forEach((z, i) => {
        pair(body, `Rear_${"AB"[i]}`, z, true);
        // Mudguards, below what the trailer swings over.
        for (const s of [1, -1]) body.plate(BLACK, s * 0.95, 0.56, [[0.8, z + 0.56], [0.98, z + 0.42], [1.05, z + 0.2], [1.05, z - 0.2], [0.98, z - 0.42], [0.8, z - 0.56], [0.77, z - 0.53], [0.95, z - 0.4], [1.02, z - 0.19], [1.02, z + 0.19], [0.95, z + 0.4], [0.77, z + 0.53]]);
    });
    // The plate, tipped down at the back where the pin comes in.
    body.box(DARK, [0, 1.03, plate], [0.9, 0.1, 0.5]);
    body.box(STEEL, [0, PLATE - 0.035, plate + 0.12], [0.95, 0.05, 0.5]);
    for (const s of [1, -1]) body.plate(STEEL, s * 0.28, 0.36, [[PLATE - 0.01, plate - 0.1], [PLATE - 0.09, plate - 0.5], [PLATE - 0.13, plate - 0.5], [PLATE - 0.06, plate - 0.1]]);
    body.bar(DARK, [-1.1, 0.62, tail + 0.04], [1.1, 0.62, tail + 0.04], 0.08, 0.14);
    for (const s of [1, -1]) body.box(RED_LIGHT, [s * 0.95, 0.64, tail - 0.01], [0.3, 0.11, 0.04]);
    body.part("Hitch", [0, PLATE, plate]);
    return body;
}

/** A rectangle across a machine, `half` wide to each side, at z. */
const ring = (half: number, low: number, high: number, z: number): V3[] => [[half, low, z], [half, high, z], [-half, high, z], [-half, low, z]];

interface Trailer {
    length: number;
    drawbar: number;
    axles: readonly number[];
}

/** What all the trailers run on: two beams, axles, legs, the pin, lights and guards at the sides. */
function chassis({ length, drawbar, axles }: Trailer): Part {
    const body = new Part("Body");
    const [front, back] = [length / 2, -length / 2];
    // Thin over the truck, deep behind it.
    const neck = drawbar - 2.25;
    for (const s of [1, -1]) body.plate(DARK, s * 0.45, 0.1, [[FLOOR - 0.01, front - 0.02], [PLATE + 0.02, front - 0.02], [PLATE + 0.02, neck], [0.92, neck - 0.35], [0.92, back + 0.1], [FLOOR - 0.01, back + 0.1]]);
    for (let z = back + 0.15; z < front - 0.1; z += 1.2) body.bar(DARK, [-1.15, FLOOR - 0.05, z], [1.15, FLOOR - 0.05, z], 0.08, 0.07);
    body.box(STEEL, [0, PLATE + 0.015, drawbar], [1.1, 0.03, 1.1]);
    body.rod(STEEL, [0, PLATE + 0.01, drawbar], [0, PLATE - 0.09, drawbar], 0.045, 0.045, 10);
    axles.forEach((z, i) => {
        pair(body, "ABC"[i]!, z);
        for (const s of [1, -1]) body.bar(DARK, [s * 0.45, 0.93, z + 0.35], [s * 0.45, WHEEL, z], 0.09, 0.09);
    });
    const [first, last] = [axles[0]!, axles.at(-1)!];
    for (const s of [1, -1]) {
        body.box(BLACK, [s * 1.08, 1.06, (first + last) / 2], [0.36, 0.035, first - last + 1.15]);
        body.box(BLACK, [s * 1.08, 0.72, last - 0.62], [0.36, 0.5, 0.025]);
        const [a, b] = [first + 0.85, neck - 0.75];
        for (const y of [0.55, 0.82]) body.bar(ALUMINIUM, [s * 1.18, y, a], [s * 1.18, y, b], 0.03, 0.1);
        for (const z of [a + 0.15, b - 0.15]) body.bar(DARK, [s * 1.15, 0.5, z], [s * 1.15, FLOOR - 0.05, z], 0.05, 0.05);
        body.box(AMBER, [s * 1.2, 0.95, (a + b) / 2], [0.02, 0.05, 0.12]);
    }
    lights(body, 2.4, 0.72, back - 0.0);
    for (const s of [1, -1]) body.bar(DARK, [s * 0.45, 0.72, back + 0.06], [s * 0.45, 0.95, back + 0.12], 0.07, 0.07);
    // The legs stand on the ground until they are wound up.
    const at = neck - 0.4;
    for (const s of [1, -1]) body.bar(DARK, [s * 0.75, 0.62, at], [s * 0.75, FLOOR - 0.03, at], 0.15, 0.15);
    const legs = body.part("Legs", [0, 0, at]);
    for (const s of [1, -1]) {
        legs.bar(STEEL, [s * 0.75, 0.04, 0], [s * 0.75, 0.8, 0], 0.1, 0.1);
        legs.box(STEEL, [s * 0.75, 0.025, 0], [0.28, 0.05, 0.28]);
    }
    legs.bar(DARK, [-0.75, 0.55, 0], [0.75, 0.55, 0], 0.05, 0.05);
    body.part("Hitch", [0, PLATE, drawbar]);
    return body;
}

/** A bed with ribbed sides that tips over its back. `inside` is `space` of the vehicle. */
function tipper(color: Paint, trailer: Trailer, inside: { width: number; height: number; to: number }): Part {
    const body = chassis(trailer);
    const { width: w, height: h, to } = inside;
    const back = -trailer.length / 2 + 0.2;
    const [floor, wall] = [0.05, 0.05];
    const bed = body.part("Bed", [0, FLOOR, back]);
    bed.box(INSIDE, [0, floor / 2, (to + 0.05) / 2], [w + 0.08, floor, to + 0.05]);
    for (const s of [1, -1]) {
        const x = s * (w / 2 + wall / 2);
        bed.box(color, [x, floor + h / 2, to / 2 + 0.02], [wall, h, to]);
        const ribs = Math.round(to / 1.15);
        for (let i = 0; i <= ribs; i++) bed.box(color, [s * (w / 2 + 0.055), floor + h / 2, 0.08 + (i / ribs) * (to - 0.12)], [0.04, h, 0.09]);
        bed.box(color, [s * (w / 2 + 0.03), floor + h, to / 2 + 0.02], [0.09, 0.08, to + 0.04]);
    }
    bed.box(color, [0, floor + h / 2, to + 0.03], [w + 0.1, h + 0.04, 0.06]);
    for (const x of [-0.8, 0, 0.8]) bed.box(color, [x, floor + h / 2, to + 0.08], [0.09, h, 0.05]);
    // A canvas rolled up along one side.
    bed.rod(HOSE, [w / 2 + 0.03, floor + h + 0.03, 0.05], [w / 2 + 0.03, floor + h + 0.03, to], 0.045, 0.045, 8);
    const gate = bed.part("Tailgate", [0, floor + h, 0]);
    gate.box(color, [0, -h / 2, -0.03], [w + 0.08, h, 0.05]);
    for (const x of [-0.85, 0, 0.85]) gate.box(color, [x, -h / 2, -0.07], [0.09, h, 0.04]);
    gate.rod(STEEL, [-w / 2 - 0.05, 0, -0.03], [w / 2 + 0.05, 0, -0.03], 0.03, 0.03, 8);
    return body;
}

function milk(trailer: Trailer): Part {
    const body = chassis(trailer);
    const { length } = trailer;
    const middle = 2.33;
    const r = 1.03;
    const half = length / 2 - 0.05;
    body.turned(STAINLESS, [0, middle, 0], "z", [[0.02, -half], [0.55, -half + 0.05], [0.88, -half + 0.16], [r, -half + 0.4], [r, half - 0.4], [0.88, half - 0.16], [0.55, half - 0.05], [0.02, half]], 28);
    for (const z of [-0.6, -0.2, 0.2, 0.6]) body.turned(ALUMINIUM, [0, middle, z * (length - 1)], "z", [[r - 0.01, -0.05], [r + 0.025, -0.05], [r + 0.025, 0.05], [r - 0.01, 0.05]], 28, true);
    body.turned(STRIPE, [0, middle, 0], "z", [[r - 0.01, -0.35], [r + 0.012, -0.35], [r + 0.012, 0.35], [r - 0.01, 0.35]], 28, true);
    // Saddles down to the frame.
    for (const z of [-length * 0.38, -length * 0.13, length * 0.13, length * 0.38]) body.box(DARK, [0, FLOOR + 0.05, z], [1.25, 0.24, 0.16]);
    // A walkway along the top, with its lids.
    for (const s of [1, -1]) body.box(ALUMINIUM, [s * 0.3, middle + r + 0.015, 0], [0.24, 0.04, length - 2]);
    for (const z of [-length / 4, length / 4]) {
        body.rod(STAINLESS, [0, middle + r - 0.05, z], [0, middle + r + 0.08, z], 0.24, 0.24, 16);
        body.rod(DARK, [0, middle + r + 0.08, z], [0, middle + r + 0.11, z], 0.19, 0.12, 16);
    }
    ladder(body, STEEL, [0.62, 1.0, -length / 2 - 0.02], [0.62, 3.2, -length / 2 + 0.12], [0.38, 0, 0], 7);
    // The cupboard with the pump and its hose, at the back.
    body.box(STAINLESS, [-0.4, 1.02, -length / 2 + 0.28], [1.1, 0.46, 0.5]);
    body.pipe(HOSE, [[-0.4, 1.15, -length / 2 + 0.02], [-0.75, 0.95, -length / 2 - 0.02], [-0.4, 0.86, -length / 2 - 0.02], [-0.05, 0.95, -length / 2 - 0.02]], 0.045);
    return body;
}

function box(trailer: Trailer, top: number): Part {
    const body = chassis(trailer);
    const { length } = trailer;
    const [w, h, y] = [2.55, top - FLOOR, (top + FLOOR) / 2];
    body.box(CANVAS, [0, y, 0], [w - 0.03, h - 0.02, length - 0.06]);
    // Rails round the edges, posts along the sides, and a stripe.
    for (const s of [1, -1]) {
        for (const at of [FLOOR + 0.06, top - 0.05]) body.box(ALUMINIUM, [s * (w / 2 - 0.02), at, 0], [0.05, 0.12, length - 0.02]);
        for (const z of [1, -1]) body.box(ALUMINIUM, [s * (w / 2 - 0.05), y, z * (length / 2 - 0.05)], [0.11, h, 0.11]);
        body.box(STRIPE, [s * (w / 2 - 0.012), FLOOR + 0.55, 0], [0.02, 0.34, length - 0.2]);
        for (let z = -length / 2 + 1.2; z < length / 2 - 0.6; z += 1.2) body.box(WHITE, [s * (w / 2 - 0.012), y, z], [0.022, h - 0.24, 0.035]);
    }
    for (const z of [1, -1]) for (const at of [FLOOR + 0.06, top - 0.05]) body.box(ALUMINIUM, [0, at, z * (length / 2 - 0.03)], [w - 0.02, 0.12, 0.05]);
    // Two doors at the back, with the bars that lock them.
    const z = -length / 2 + 0.02;
    body.box(DARK, [0, y, z], [0.025, h - 0.24, 0.03]);
    for (const x of [-0.8, -0.35, 0.35, 0.8]) {
        body.rod(STEEL, [x, FLOOR + 0.1, z - 0.025], [x, top - 0.1, z - 0.025], 0.02, 0.02, 6);
        body.box(STEEL, [x, FLOOR + 0.95, z - 0.04], [0.24, 0.04, 0.03]);
    }
    return body;
}

export const smallSemiTruck = (): Part => semiTruck({ color: RED, length: 6, front: 1.75, rear: [-1.55], plate: -1.3, cab: 0.95, roof: 3, top: 3 });
export const largeSemiTruck = (): Part => semiTruck({ color: BLUE, length: 7.2, front: 2.3, rear: [-1.4, -2.75], plate: -2.05, cab: 1.2, roof: 3.25, top: 3.72 });
export const shortTipper = (): Part => tipper(GREEN, { length: 8.6, drawbar: 3.4, axles: [-1.75, -3.05] }, { width: 2.4, height: 1.35, to: 8.25 });
export const longTipper = (): Part => tipper(ALUMINIUM, { length: 12.2, drawbar: 5.2, axles: [-2.1, -3.4, -4.7] }, { width: 2.42, height: 1.42, to: 11.85 });
export const milkTrailer = (): Part => milk({ length: 10, drawbar: 4.1, axles: [-2.35, -3.65] });
export const boxTrailer = (): Part => box({ length: 12.2, drawbar: 5.2, axles: [-2.1, -3.4, -4.7] }, 3.88);
