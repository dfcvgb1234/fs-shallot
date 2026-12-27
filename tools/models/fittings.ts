import { paint, type Paint, type Part, type V3 } from "./shapes";

/** What several of the machines have: paints, the frame a tractor carries them by, lights, and spray booms. */

export const STEEL = paint("Steel", 0x8f969b, 0.45, 0.3);
export const STAINLESS = paint("Stainless", 0xb9bfc2, 0.35, 0.35);
export const DARK = paint("Dark steel", 0x33373b);
export const BLACK = paint("Black plastic", 0x1f2123, 0.75);
export const HOSE = paint("Hose", 0x232528, 0.85);
export const RUBBER = paint("Rubber", 0x2e2e31, 0.95);
export const WHITE = paint("White", 0xe6e6df);
export const TANK = paint("Tank", 0xe9e8dc, 0.42);
export const RED_LIGHT = paint("Rear light", 0xa3161a, 0.4);
export const AMBER = paint("Beacon", 0xe08a1c, 0.4);
export const LAMP = paint("Lamp", 0xf0efe2, 0.3);
export const GRANULES = paint("Granules", 0xe4e2d8, 0.95);
export const YELLOW = paint("Nozzle", 0xe0b01c);
export const GLASS = paint("Glass", 0x24333a, 0.12, 0.1);

/** The frame that goes on a tractor's three arms: two pins at `y`, a mast to the top link, at `z`. */
export function headstock(part: Part, color: Paint, z: number, y = 0.49, height = 0.75): void {
    for (const s of [1, -1]) {
        part.plate(color, s * 0.43, 0.05, [[y - 0.16, z - 0.2], [y - 0.16, z + 0.08], [y + 0.12, z + 0.08], [y + height * 0.6, z - 0.12], [y + height * 0.6, z - 0.2]]);
        part.rod(STEEL, [s * 0.36, y, z], [s * 0.52, y, z], 0.03, 0.03, 8);
        part.bar(color, [s * 0.41, y + height * 0.55, z - 0.16], [s * 0.07, y + height, z - 0.1], 0.07, 0.07);
        part.plate(color, s * 0.07, 0.025, [[y + height - 0.1, z - 0.16], [y + height - 0.1, z + 0.04], [y + height + 0.06, z + 0.04], [y + height + 0.06, z - 0.16]]);
    }
    part.bar(color, [-0.43, y - 0.08, z - 0.14], [0.43, y - 0.08, z - 0.14], 0.1, 0.1);
    part.bar(color, [-0.43, y + height * 0.5, z - 0.17], [0.43, y + height * 0.5, z - 0.17], 0.08, 0.08);
    // The shaft that the tractor drives it with.
    part.rod(BLACK, [0, y + 0.12, z - 0.35], [0, y + 0.14, z + 0.02], 0.055, 0.055, 10);
}

/** Rear lights on a bar, with striped warning boards. */
export function lights(part: Part, width: number, y: number, z: number): void {
    part.bar(DARK, [-width / 2, y, z + 0.03], [width / 2, y, z + 0.03], 0.05, 0.05);
    for (const s of [1, -1]) {
        const x = s * (width / 2 - 0.15);
        part.box(WHITE, [x, y, z], [0.28, 0.28, 0.02]);
        for (const k of [-1, 0, 1]) part.bar(RED_LIGHT, [x + k * 0.09 - 0.05, y - 0.11, z - 0.012], [x + k * 0.09 + 0.05, y + 0.11, z - 0.012], 0.045, 0.012);
        part.box(RED_LIGHT, [x - s * 0.25, y, z - 0.015], [0.18, 0.09, 0.05]);
        part.box(AMBER, [x - s * 0.37, y, z - 0.015], [0.05, 0.09, 0.05]);
    }
}

/** Rungs between two rails, from the ground up. */
export function ladder(part: Part, color: Paint, foot: V3, head: V3, across: V3, rungs: number): void {
    const at = (t: number, s: number): V3 => [0, 1, 2].map((i) => foot[i]! + (head[i]! - foot[i]!) * t + (across[i]! * s) / 2) as V3;
    for (const s of [1, -1]) part.rod(color, at(0, s), at(1, s), 0.018, 0.018, 6);
    for (let i = 0; i < rungs; i++) part.bar(color, at((i + 0.5) / rungs, -1), at((i + 0.5) / rungs, 1), 0.07, 0.025);
}

export interface Truss {
    from: V3;
    /** which way it runs, and which way its nozzles point */
    along: V3;
    down: V3;
    length: number;
    /** how high it is at each end */
    height: readonly [number, number];
    color: Paint;
    /** meters from its start to the first nozzle */
    first?: number;
}

/** Meters between the nozzles of a boom. */
const NOZZLES = 0.5;

/** A stretch of spray boom: two chords braced by struts, and the pipe with its nozzles along the bottom. */
export function truss(part: Part, { from, along, down, length, height: [h0, h1], color, first = NOZZLES / 2 }: Truss): void {
    const at = (t: number, drop: number): V3 => [0, 1, 2].map((i) => from[i]! + along[i]! * t + down[i]! * drop) as V3;
    const top = (t: number) => -h0 / 2 - ((h1 - h0) / 2) * (t / length) * 1.6;
    const bottom = h0 / 2;
    const bays = Math.max(2, Math.round(length / 0.75));
    part.bar(color, at(0, top(0)), at(length, top(length)), 0.055, 0.055);
    part.bar(color, at(0, bottom), at(length, bottom), 0.065, 0.065);
    part.bar(color, at(0.03, top(0)), at(0.03, bottom), 0.07, 0.07);
    part.bar(color, at(length - 0.03, top(length)), at(length - 0.03, bottom), 0.06, 0.06);
    for (let i = 0; i < bays; i++) {
        const [a, b, c] = [(i / bays) * length, ((i + 0.5) / bays) * length, ((i + 1) / bays) * length];
        part.rod(color, at(a, top(a)), at(b, bottom), 0.018, 0.018, 5);
        part.rod(color, at(b, bottom), at(c, top(c)), 0.018, 0.018, 5);
    }
    part.rod(STAINLESS, at(0.05, bottom + 0.07), at(length - 0.05, bottom + 0.07), 0.016, 0.016, 6);
    for (let t = first; t < length - 0.02; t += NOZZLES) {
        part.rod(BLACK, at(t, bottom + 0.05), at(t, bottom + 0.14), 0.024, 0.024, 6);
        part.rod(YELLOW, at(t, bottom + 0.14), at(t, bottom + 0.17), 0.022, 0.014, 6);
    }
}
