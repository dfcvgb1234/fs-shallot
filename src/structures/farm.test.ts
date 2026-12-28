import { expect, test } from "bun:test";
import { rotate } from "../vehicles/rig";
import { Silo, STRUCTURE_LIST, STRUCTURE_TYPES } from ".";
import { turned } from "../view/shapes";

test("every building has its own kind and label, and stands within its footprint", () => {
    expect(new Set(STRUCTURE_LIST.map((s) => s.kind)).size).toBe(STRUCTURE_TYPES.length);
    expect(new Set(STRUCTURE_LIST.map((s) => s.label)).size).toBe(STRUCTURE_TYPES.length);
    for (const Type of STRUCTURE_TYPES) {
        const structure = new Type();
        for (const { offset, size, rotation } of structure.parts()) {
            // The silo's spout hangs over the vehicle it loads, well above it.
            const over = structure instanceof Silo && offset[1] > 5 ? 2 : 0;
            expect(Math.min(...size)).toBeGreaterThan(0);
            for (const sx of [-0.5, 0.5])
                for (const sz of [-0.5, 0.5]) {
                    const corner = rotate(rotation ?? [0, 0, 0, 1], [size[0] * sx, 0, size[2] * sz]);
                    // Eaves, steps and frames may stick out a little.
                    expect(Math.abs(offset[0] + corner[0])).toBeLessThan(structure.width / 2 + 1);
                    expect(Math.abs(offset[2] + corner[2])).toBeLessThan(structure.depth / 2 + 2.1 + over);
                }
        }
    }
});

test("turned shapes are closed, face outward and have the volume of a unit solid", () => {
    const volumes = { cylinder: Math.PI / 4, cone: Math.PI / 12, dome: Math.PI / 6 };
    for (const [shape, exact] of Object.entries(volumes) as [keyof typeof volumes, number][]) {
        const { vertices, indices } = turned(shape);
        const p = (k: number) => [0, 1, 2].map((c) => vertices[indices[k]! * 8 + c]!) as [number, number, number];
        const n = (k: number) => [4, 5, 6].map((c) => vertices[indices[k]! * 8 + c]!) as [number, number, number];
        let volume = 0;
        for (let k = 0; k < indices.length; k += 3) {
            const [a, b, c] = [p(k), p(k + 1), p(k + 2)];
            const u = b.map((v, i) => v - a[i]!);
            const w = c.map((v, i) => v - a[i]!);
            const face = [u[1]! * w[2]! - u[2]! * w[1]!, u[2]! * w[0]! - u[0]! * w[2]!, u[0]! * w[1]! - u[1]! * w[0]!];
            const normal = n(k);
            expect(face[0]! * normal[0] + face[1]! * normal[1] + face[2]! * normal[2]).toBeGreaterThan(0);
            volume += (a[0] * face[0]! + a[1] * face[1]! + a[2] * face[2]!) / 6;
        }
        expect(Math.abs(volume / exact - 1)).toBeLessThan(0.05);
    }
});
