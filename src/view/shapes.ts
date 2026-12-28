import { Meshes, type MeshHandle, type World } from "@dylanebert/shallot";
import type { PartShape } from "../structures/structure";
import type { Vec3 } from "../vehicles/rig";

/** The shared unit meshes of the parts that aren't boxes. */
export const StructureMeshes = {
    create: () => new Map<PartShape, MeshHandle>(),
};

/** MeshInstance values for a part's shape; a box is the engine's default mesh. */
export function partMesh(world: World, shape: PartShape = "box"): { mesh?: MeshHandle } {
    if (shape === "box") return {};
    const cache = world.resource(StructureMeshes);
    let mesh = cache.get(shape);
    if (!mesh) {
        mesh = world.resource(Meshes).add({ name: `structure ${shape}`, ...(shape === "prism" ? prism() : turned(shape)) });
        cache.set(shape, mesh);
    }
    return { mesh };
}

/** A shape turned around the vertical: its outline from bottom to top, 24 sides, shaded smoothly around. */
export function turned(shape: "cylinder" | "cone" | "dome"): { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> } {
    const sides = 24;
    // Rings as [radius, y, outward normal, upward normal]; each pair of rings is one band.
    type Ring = [r: number, y: number, out: number, up: number];
    const bands: [Ring, Ring][] = [];
    if (shape === "cylinder")
        bands.push(
            [[0, -0.5, 0, -1], [0.5, -0.5, 0, -1]],
            [[0.5, -0.5, 1, 0], [0.5, 0.5, 1, 0]],
            [[0.5, 0.5, 0, 1], [0, 0.5, 0, 1]],
        );
    else if (shape === "cone") {
        const l = Math.hypot(1, 0.5);
        bands.push([[0, 0, 0, -1], [0.5, 0, 0, -1]], [[0.5, 0, 1 / l, 0.5 / l], [0, 1, 1 / l, 0.5 / l]]);
    } else {
        const steps = 6;
        const ring = (i: number): Ring => {
            const a = (i / steps) * (Math.PI / 2);
            const l = Math.hypot(2 * Math.cos(a), Math.sin(a));
            return [Math.cos(a) / 2, Math.sin(a), (2 * Math.cos(a)) / l, Math.sin(a) / l];
        };
        for (let i = 0; i < steps; i++) bands.push([ring(i), ring(i + 1)]);
    }
    const vertices: number[] = [];
    const indices: number[] = [];
    for (const band of bands) {
        const base = vertices.length / 8;
        for (let i = 0; i <= sides; i++) {
            const a = (i / sides) * Math.PI * 2;
            const [sin, cos] = [Math.sin(a), Math.cos(a)];
            for (const [r, y, out, up] of band) vertices.push(sin * r, y, cos * r, 0, sin * out, up, cos * out, 0);
        }
        for (let i = 0; i < sides; i++) {
            const k = base + i * 2;
            if (band[0][0] > 0) indices.push(k, k + 2, k + 1);
            if (band[1][0] > 0) indices.push(k + 1, k + 2, k + 3);
        }
    }
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

/** The gable prism: base 1 deep along z at y 0, apex at y 1, 1 thick along x, centered on x and z. */
function prism(): { vertices: Float32Array<ArrayBuffer>; indices: Uint32Array<ArrayBuffer> } {
    // Corners: front/back (z ±0.5) at the base, apex at y 1, each on both sides (x ±0.5).
    const faces: { corners: Vec3[]; normal: Vec3 }[] = [];
    const slope = 1 / Math.hypot(1, 0.5);
    for (const side of [-0.5, 0.5]) {
        const triangle: Vec3[] = [
            [side, 0, -0.5],
            [side, 0, 0.5],
            [side, 1, 0],
        ];
        faces.push({ corners: side > 0 ? triangle : [triangle[0]!, triangle[2]!, triangle[1]!], normal: [Math.sign(side), 0, 0] });
    }
    // Sloped faces (front and back), and the base.
    const quads: { corners: Vec3[]; normal: Vec3 }[] = [
        { corners: [[-0.5, 0, 0.5], [0.5, 0, 0.5], [0.5, 1, 0], [-0.5, 1, 0]], normal: [0, 0.5 * slope, slope] },
        { corners: [[0.5, 0, -0.5], [-0.5, 0, -0.5], [-0.5, 1, 0], [0.5, 1, 0]], normal: [0, 0.5 * slope, -slope] },
        { corners: [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5]], normal: [0, -1, 0] },
    ];
    const vertices: number[] = [];
    const indices: number[] = [];
    const push = (corners: Vec3[], normal: Vec3) => {
        const base = vertices.length / 8;
        // Wind each face counter-clockwise seen along -normal (from outside).
        const [a, b, c] = corners as [Vec3, Vec3, Vec3];
        const cross: Vec3 = [
            (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
            (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
            (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
        ];
        const flip = cross[0] * normal[0] + cross[1] * normal[1] + cross[2] * normal[2] < 0;
        const ordered = flip ? [...corners].reverse() : corners;
        for (const p of ordered) vertices.push(p[0], p[1], p[2], 0, normal[0], normal[1], normal[2], 0);
        for (let k = 1; k + 1 < ordered.length; k++) indices.push(base, base + k, base + k + 1);
    };
    for (const face of [...faces, ...quads]) push(face.corners, face.normal);
    return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}
