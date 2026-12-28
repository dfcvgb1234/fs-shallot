import { mulberry32 } from "../terrain/noise";
import type { Species } from "./placement";

type Vec3 = [number, number, number];
/** linear RGB */
type Rgb = [number, number, number];

export interface PlantMesh {
    vertices: Float32Array;
    indices: Uint32Array;
    color: Float32Array;
}

const BARK: Rgb = [0.075, 0.047, 0.026];
const BIRCH_BARK: Rgb = [0.46, 0.44, 0.38];

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const normalize = (v: Vec3): Vec3 => {
    const l = Math.hypot(...v) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
];

/** An icosahedron split once: 42 points, 80 faces, counter-clockwise from outside. */
const BALL = (() => {
    const p = (1 + Math.sqrt(5)) / 2;
    const points: Vec3[] = (
        [
            [-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p],
            [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1],
        ] as Vec3[]
    ).map(normalize);
    const coarse = [
        [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
        [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
    ] as Vec3[];
    const middles = new Map<string, number>();
    const middle = (a: number, b: number) => {
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        let index = middles.get(key);
        if (index === undefined) {
            const [u, v] = [points[a]!, points[b]!];
            index = points.push(normalize([u[0] + v[0], u[1] + v[1], u[2] + v[2]])) - 1;
            middles.set(key, index);
        }
        return index;
    };
    const faces: Vec3[] = [];
    for (const [a, b, c] of coarse) {
        const ab = middle(a, b);
        const bc = middle(b, c);
        const ca = middle(c, a);
        faces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    return { points, faces, coarse };
})();

/** Collects faceted triangles. A vertex's uv.y is how much it sways: 0 at the ground, 1 at `height`;
 * uv.x is 1 on leaves that fall. */
export class Builder {
    private vertices: number[] = [];
    private colors: number[] = [];
    /** 1 while adding leaves that fall */
    private falls = 0;

    private readonly height: number;
    private readonly far: boolean;

    constructor(height: number, far: boolean) {
        this.height = height;
        this.far = far;
    }

    /** One flat triangle, counter-clockwise from outside. `round` (0–1) bends its normals toward `center`'s sphere. */
    triangle(corners: [Vec3, Vec3, Vec3], colors: [Rgb, Rgb, Rgb], center?: Vec3, round = 0): void {
        const flat = normalize(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])));
        corners.forEach((p, k) => {
            const out = center ? normalize(sub(p, center)) : flat;
            const n = normalize([
                flat[0] + (out[0] - flat[0]) * round,
                flat[1] + (out[1] - flat[1]) * round,
                flat[2] + (out[2] - flat[2]) * round,
            ]);
            const sway = Math.max(0, Math.min(1, p[1] / this.height)) ** 2;
            this.vertices.push(...p, this.falls, ...n, sway);
            this.colors.push(...colors[k]!, 1);
        });
    }

    /** A tapered six-sided trunk or branch. */
    trunk(from: Vec3, to: Vec3, r0: number, r1: number, color: Rgb, sides = 6): void {
        const ring = (c: Vec3, r: number, i: number): Vec3 => {
            const a = (i / sides) * Math.PI * 2;
            return [c[0] + Math.cos(a) * r, c[1], c[2] + Math.sin(a) * r];
        };
        const shade = mix(color, [0, 0, 0], 0.25);
        for (let i = 0; i < sides; i++) {
            const a = ring(from, r0, i);
            const b = ring(from, r0, i + 1);
            const c = ring(to, r1, i + 1);
            const e = ring(to, r1, i);
            this.triangle([a, c, b], [shade, color, shade]);
            this.triangle([a, e, c], [shade, color, color]);
        }
    }

    /** A lumpy ball of leaves, darker underneath. */
    leaves(center: Vec3, radii: Vec3, dark: Rgb, light: Rgb, random: () => number, lumps = 0.22): void {
        const points = BALL.points.map((p): Vec3 => {
            const r = 1 - lumps / 2 + random() * lumps;
            return [center[0] + p[0] * radii[0] * r, center[1] + p[1] * radii[1] * r, center[2] + p[2] * radii[2] * r];
        });
        this.falls = 1;
        for (const [a, b, c] of this.far ? BALL.coarse : BALL.faces) {
            const tone = (random() - 0.5) * 0.25;
            const shade = (k: number) => mix(dark, light, Math.max(0, Math.min(1, 0.5 + BALL.points[k]![1] * 0.55 + tone)));
            this.triangle([points[a]!, points[b]!, points[c]!], [shade(a), shade(b), shade(c)], center, 0.55);
        }
        this.falls = 0;
    }

    /** One skirt of a conifer: a cone with a ragged hem, and its underside. */
    skirt(y0: number, y1: number, radius: number, dark: Rgb, light: Rgb, random: () => number, sides = 9): void {
        const turn = random() * Math.PI;
        const hem = Array.from({ length: sides }, (_, i): Vec3 => {
            const a = turn + (i / sides) * Math.PI * 2;
            const r = radius * (0.82 + random() * 0.3);
            return [Math.cos(a) * r, y0 - random() * 0.25, Math.sin(a) * r];
        });
        const tip: Vec3 = [0, y1, 0];
        const under: Vec3 = [0, y0 + (y1 - y0) * 0.25, 0];
        for (let i = 0; i < sides; i++) {
            const a = hem[i]!;
            const b = hem[(i + 1) % sides]!;
            this.triangle([a, tip, b], [light, mix(dark, light, 0.35), light]);
            this.triangle([a, b, under], [dark, dark, dark]);
        }
    }

    build(): PlantMesh {
        const count = this.vertices.length / 8;
        return {
            vertices: new Float32Array(this.vertices),
            indices: Uint32Array.from({ length: count }, (_, i) => i),
            color: new Float32Array(this.colors),
        };
    }
}

/** A plant's mesh at scale 1, in meters, standing on y = 0. `variant` reshapes it; `far` has a quarter of the leaves' faces. */
export function plantMesh(species: Species, variant = 0, far = false): PlantMesh {
    const random = mulberry32(977 * (variant + 1) + species.length * 31);
    if (species === "spruce") {
        const height = 8.5;
        const b = new Builder(height, far);
        b.trunk([0, -0.5, 0], [0, 2.2, 0], 0.24, 0.17, BARK);
        const dark: Rgb = [0.007, 0.027, 0.012];
        const light: Rgb = [0.022, 0.078, 0.027];
        const tiers = 5;
        for (let i = 0; i < tiers; i++) {
            const t = i / tiers;
            const y = 1.2 + t * (height - 1.8);
            b.skirt(y, Math.min(height, y + 2.6 - t * 0.6), 2.05 * (1 - t * 0.78), dark, light, random);
        }
        return b.build();
    }
    if (species === "oak") {
        const b = new Builder(7, far);
        b.trunk([0, -0.5, 0], [0.1, 3.4, 0], 0.32, 0.2, BARK);
        const dark: Rgb = [0.018, 0.052, 0.008];
        const light: Rgb = [0.075, 0.165, 0.022];
        b.leaves([0.1, 4.9, 0], [2.1, 1.9, 2.1], dark, light, random);
        const turn = random() * Math.PI * 2;
        for (let i = 0; i < 3; i++) {
            const a = turn + (i / 3) * Math.PI * 2;
            const r = 1.35 + random() * 0.35;
            const s = 1.25 + random() * 0.35;
            b.leaves([Math.cos(a) * r, 3.7 + random() * 0.9, Math.sin(a) * r], [s, s * 0.85, s], dark, light, random);
        }
        return b.build();
    }
    if (species === "birch") {
        const b = new Builder(7.6, far);
        b.trunk([0, -0.5, 0], [0.12, 5.4, 0.05], 0.17, 0.08, BIRCH_BARK);
        const dark: Rgb = [0.045, 0.092, 0.012];
        const light: Rgb = [0.145, 0.235, 0.034];
        b.leaves([0.1, 5.7, 0.05], [1.15, 1.75, 1.15], dark, light, random);
        b.leaves([0.55, 4.1, 0.3], [0.95, 1.15, 0.95], dark, light, random);
        b.leaves([-0.5, 3.9, -0.35], [0.9, 1.05, 0.9], dark, light, random);
        return b.build();
    }
    // Bushes: a few low mounds of leaves, partly sunk in the ground.
    const b = new Builder(1.5, far);
    const dark: Rgb = species === "bush" ? [0.014, 0.043, 0.008] : [0.022, 0.05, 0.014];
    const light: Rgb = species === "bush" ? [0.06, 0.125, 0.02] : [0.07, 0.135, 0.032];
    const mounds: [Vec3, Vec3][] = [
        [[0, 0.5, 0], [0.95, 0.8, 0.95]],
        [[0.75, 0.32, 0.25], [0.65, 0.55, 0.65]],
        [[-0.5, 0.35, 0.6], [0.6, 0.55, 0.6]],
    ];
    for (const [center, radii] of mounds) b.leaves(center, radii, dark, light, random, 0.3);
    if (species === "flowering-bush" && !far) {
        const petals: Rgb[] = [[0.72, 0.6, 0.62], [0.62, 0.2, 0.3]];
        for (let i = 0; i < 26; i++) {
            const [center, radii] = mounds[i % mounds.length]!;
            const a = random() * Math.PI * 2;
            const up = 0.25 + random() * 0.7;
            const out = Math.sqrt(1 - up * up);
            const n: Vec3 = [Math.cos(a) * out, up, Math.sin(a) * out];
            const at: Vec3 = [center[0] + n[0] * radii[0], center[1] + n[1] * radii[1], center[2] + n[2] * radii[2]];
            const u = normalize(cross([0.3, 1, 0.1], n));
            const v = cross(n, u);
            const s = 0.09;
            const c = petals[i % 2]!;
            const corner = (p: number, q: number): Vec3 => [
                at[0] + (n[0] * 0.6 + u[0] * p + v[0] * q) * s,
                at[1] + (n[1] * 0.6 + u[1] * p + v[1] * q) * s,
                at[2] + (n[2] * 0.6 + u[2] * p + v[2] * q) * s,
            ];
            b.triangle([corner(-1, -1), corner(1, -1), corner(1, 1)], [c, c, c]);
            b.triangle([corner(-1, -1), corner(1, 1), corner(-1, 1)], [c, c, c]);
        }
    }
    return b.build();
}

/** Side of one square patch of grass, in meters. */
export const PATCH_SIZE = 8;
export const TUFTS_PER_PATCH = 400;
export const BLADES_PER_TUFT = 5;

/**
 * A patch of grass, one triangle per blade. The shader shapes the blades, so a vertex only says where its
 * blade stands (x, z) and its tuft's rank (y, 0–1), with the corner in uv: x across (−1, 1, 0), y up it.
 * Tufts are in rank order and the shader drops high ranks with distance, so a distant patch can use a
 * mesh with only the first `share` of the tufts and look the same. Two more vertices, in no triangle, give the mesh of
 * every share the same bounds: the engine stores positions as fractions of those, and a blade's shape hangs on its exact place.
 */
export function grassPatch(share = 1): { vertices: Float32Array; indices: Uint32Array } {
    const random = mulberry32(4242);
    const blades = Math.ceil(TUFTS_PER_PATCH * share) * BLADES_PER_TUFT;
    const vertices = new Float32Array((blades * 3 + 2) * 8);
    let v = 0;
    let tuft = [0, 0];
    for (let i = 0; i < blades; i++) {
        if (i % BLADES_PER_TUFT === 0) tuft = [(random() - 0.5) * PATCH_SIZE, (random() - 0.5) * PATCH_SIZE];
        const x = tuft[0]! + (random() - 0.5) * 0.32;
        const z = tuft[1]! + (random() - 0.5) * 0.32;
        const rank = Math.floor(i / BLADES_PER_TUFT) / TUFTS_PER_PATCH;
        for (const [u, t] of [[-1, 0], [1, 0], [0, 1]] as const) {
            vertices.set([x, rank, z, u, 0, 1, 0, t], v);
            v += 8;
        }
    }
    const half = PATCH_SIZE / 2 + 0.16;
    vertices.set([-half, 0, -half, -1, 0, 1, 0, 0, half, 1, half, 1, 0, 1, 0, 1], v);
    return { vertices, indices: Uint32Array.from({ length: blades * 3 }, (_, i) => i) };
}
