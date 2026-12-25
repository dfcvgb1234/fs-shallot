import type { Point2 } from "../fields/geometry";

export type BarrierType = "hedge" | "wood-fence" | "wire-fence";

export interface BarrierSpec {
    label: string;
    /** meters of line one piece covers, about */
    piece: number;
    /** meters across */
    width: number;
}

export const BARRIER_TYPES: Record<BarrierType, BarrierSpec> = {
    hedge: { label: "Hedge", piece: 2, width: 1.1 },
    "wood-fence": { label: "Wooden fence", piece: 2.5, width: 0.2 },
    "wire-fence": { label: "Wire fence", piece: 3, width: 0.2 },
};
export const BARRIER_TYPE_LIST = Object.keys(BARRIER_TYPES) as BarrierType[];

/** Meters of line a gate takes up. */
export const GATE_LENGTH = 4.5;

export interface Gate {
    id: number;
    /** the stretch of line it is in, from corner `segment` to the next */
    segment: number;
    /** meters from that corner to its middle */
    along: number;
}

/** A hedge or fence along a line of points. */
export interface Barrier {
    id: number;
    type: BarrierType;
    points: Point2[];
    gates: Gate[];
}

/** One drawn piece: a stretch of line, a gate, or the post that ends a run. */
export interface Piece {
    kind: "panel" | "post" | "gate";
    from: Point2;
    to: Point2;
}

const between = (a: Point2, b: Point2, t: number): Point2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const segmentLength = (a: Point2, b: Point2) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/** Split a barrier into the pieces it is drawn with. A run of panels starts each with its post and ends with one. */
export function piecesOf(barrier: Pick<Barrier, "type" | "points" | "gates">): Piece[] {
    const out: Piece[] = [];
    const { piece } = BARRIER_TYPES[barrier.type];
    for (let s = 0; s + 1 < barrier.points.length; s++) {
        const a = barrier.points[s]!;
        const b = barrier.points[s + 1]!;
        const length = segmentLength(a, b);
        if (length < 1e-6) continue;
        const run = (from: number, to: number) => {
            if (to - from < 0.05) return;
            const count = Math.max(1, Math.round((to - from) / piece));
            const at = (k: number) => between(a, b, (from + ((to - from) * k) / count) / length);
            for (let k = 0; k < count; k++) out.push({ kind: "panel", from: at(k), to: at(k + 1) });
            out.push({ kind: "post", from: at(count), to: at(count) });
        };
        let from = 0;
        for (const gate of barrier.gates.filter((g) => g.segment === s).sort((g, h) => g.along - h.along)) {
            run(from, gate.along - GATE_LENGTH / 2);
            from = gate.along + GATE_LENGTH / 2;
            out.push({
                kind: "gate",
                from: between(a, b, (gate.along - GATE_LENGTH / 2) / length),
                to: between(a, b, from / length),
            });
        }
        run(from, length);
    }
    return out;
}

/** The point of a barrier nearest a ground point: its segment, meters along that, and how far away it is. */
export function nearestOn(points: readonly Point2[], x: number, z: number): { segment: number; along: number; distance: number } {
    let best = { segment: 0, along: 0, distance: Infinity };
    for (let s = 0; s + 1 < points.length; s++) {
        const a = points[s]!;
        const b = points[s + 1]!;
        const length = segmentLength(a, b);
        if (length < 1e-6) continue;
        const along = Math.max(0, Math.min(length, ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / length));
        const [px, pz] = between(a, b, along / length);
        const distance = Math.hypot(px - x, pz - z);
        if (distance < best.distance) best = { segment: s, along, distance };
    }
    return best;
}

/** Where a gate can go near `along` on a segment, pushed clear of its ends and other gates; null if it won't fit. */
export function gateSpot(barrier: Pick<Barrier, "points" | "gates">, segment: number, along: number): number | null {
    const length = segmentLength(barrier.points[segment]!, barrier.points[segment + 1]!);
    const taken = barrier.gates.filter((g) => g.segment === segment).map((g) => g.along);
    const fits = (at: number) =>
        at >= GATE_LENGTH / 2 - 1e-6 &&
        at <= length - GATE_LENGTH / 2 + 1e-6 &&
        taken.every((g) => Math.abs(g - at) >= GATE_LENGTH - 1e-6);
    const candidates = [along, GATE_LENGTH / 2, length - GATE_LENGTH / 2, ...taken.flatMap((g) => [g - GATE_LENGTH, g + GATE_LENGTH])];
    let best: number | null = null;
    for (const at of candidates)
        if (fits(at) && (best === null || Math.abs(at - along) < Math.abs(best - along))) best = at;
    // A gate far from where the cursor points isn't what was asked for.
    return best !== null && Math.abs(best - along) <= GATE_LENGTH ? best : null;
}
