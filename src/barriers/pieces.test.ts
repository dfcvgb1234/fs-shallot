import { expect, test } from "bun:test";
import type { Point2 } from "../fields/geometry";
import { gateMesh, panelMesh, postMesh } from "./meshes";
import { BARRIER_TYPE_LIST, type Barrier, GATE_LENGTH, gateSpot, nearestOn, piecesOf, segmentLength } from "./pieces";

const line = (points: Point2[], gates: Barrier["gates"] = []): Barrier => ({ id: 1, type: "wood-fence", points, gates });
const covered = (barrier: Barrier, kind: string) =>
    piecesOf(barrier).filter((p) => p.kind === kind).reduce((sum, p) => sum + segmentLength(p.from, p.to), 0);

test("panels cover a line end to end, around its corners", () => {
    const barrier = line([[0, 0], [31, 0], [31, 17]]);
    const panels = piecesOf(barrier).filter((p) => p.kind === "panel");
    expect(covered(barrier, "panel")).toBeCloseTo(48);
    expect(panels[0]!.from).toEqual([0, 0]);
    expect(panels.at(-1)!.to).toEqual([31, 17]);
    for (let i = 0; i + 1 < panels.length; i++) expect(segmentLength(panels[i]!.to, panels[i + 1]!.from)).toBeLessThan(1e-9);
    for (const p of panels) expect(Math.abs(segmentLength(p.from, p.to) - 2.5)).toBeLessThan(0.5);
});

test("a gate opens a gap its own length, with a post on either side", () => {
    const barrier = line([[0, 0], [30, 0]], [{ id: 2, segment: 0, along: 12 }]);
    expect(covered(barrier, "gate")).toBeCloseTo(GATE_LENGTH);
    expect(covered(barrier, "panel")).toBeCloseTo(30 - GATE_LENGTH);
    for (const p of piecesOf(barrier).filter((q) => q.kind === "panel"))
        expect(p.to[0] <= 12 - GATE_LENGTH / 2 + 1e-9 || p.from[0] >= 12 + GATE_LENGTH / 2 - 1e-9).toBe(true);
});

test("gates are pushed clear of corners and each other, and refused where they don't fit", () => {
    const barrier = line([[0, 0], [20, 0], [20, 3]], [{ id: 2, segment: 0, along: 10 }]);
    expect(gateSpot(barrier, 0, 0.5)).toBeCloseTo(GATE_LENGTH / 2);
    expect(gateSpot(barrier, 0, 11)).toBeCloseTo(10 + GATE_LENGTH);
    expect(gateSpot(barrier, 1, 1)).toBeNull();
    expect(nearestOn(barrier.points, 7, 2)).toEqual({ segment: 0, along: 7, distance: 2 });
});

test("every mesh's normals point out of its faces", () => {
    const meshes = [...BARRIER_TYPE_LIST.flatMap((t) => [panelMesh(t), panelMesh(t, 1), postMesh(t)]), gateMesh()];
    for (const { vertices, indices } of meshes) {
        // The volume enclosed by outward faces is positive.
        let volume = 0;
        const p = (k: number) => [0, 1, 2].map((c) => vertices[indices[k]! * 8 + c]!) as [number, number, number];
        for (let k = 0; k < indices.length; k += 3) {
            const [a, b, c] = [p(k), p(k + 1), p(k + 2)];
            volume +=
                (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
        }
        expect(volume).toBeGreaterThan(0);
    }
});
