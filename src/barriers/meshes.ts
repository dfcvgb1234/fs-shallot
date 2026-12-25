import { MaterialPlugin, materialLayout, materialType, lit } from "@dylanebert/shallot/standard/rendering";
import * as d from "typegpu/data";
import { mulberry32 } from "../terrain/noise";
import { Builder, type PlantMesh } from "../vegetation/meshes";
import { BARRIER_TYPES, type BarrierType, GATE_LENGTH } from "./pieces";

type Vec3 = [number, number, number];
/** linear RGB */
type Rgb = [number, number, number];

/** Hedges, fences and gates: the mesh's vertex colors, lit. */
export const PaintedMaterial = materialType({
    name: "Painted",
    layout: materialLayout(d.struct({ shade: d.f32 }), {}),
    defaults: { shade: 1 },
    fragmentInputs: { color: true },
    fragment: (ctx) => {
        "use gpu";
        return d.vec4f(lit(ctx.color.xyz.mul(ctx.parameters.shade), ctx.worldNormal), 1);
    },
});
export const PaintedMaterialPlugin = MaterialPlugin(PaintedMaterial);

const WOOD: Rgb = [0.205, 0.125, 0.066];
const WOOD_DARK: Rgb = [0.135, 0.08, 0.042];
const POST: Rgb = [0.24, 0.185, 0.125];
const WIRE: Rgb = [0.3, 0.31, 0.32];
const GATE_STEEL: Rgb = [0.36, 0.39, 0.41];

/** A box between two corners, or a bar from `a` to `b` in the xy plane when `slant` is given. */
function box(b: Builder, low: Vec3, high: Vec3, color: Rgb, slant = 0): void {
    const corner = (i: number): Vec3 => {
        const x = i & 1 ? high[0] : low[0];
        const t = i & 1 ? 1 : 0;
        return [x, (i & 2 ? high[1] : low[1]) + slant * t, i & 4 ? high[2] : low[2]];
    };
    const faces = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]];
    for (const [p, q, r, s] of faces as [number, number, number, number][]) {
        b.triangle([corner(p), corner(q), corner(r)], [color, color, color]);
        b.triangle([corner(p), corner(r), corner(s)], [color, color, color]);
    }
}

const fencePost = (b: Builder, x: number, type: "wood-fence" | "wire-fence") => {
    const [r, h] = type === "wood-fence" ? [0.075, 1.3] : [0.05, 1.25];
    box(b, [x - r, -0.5, -r], [x + r, h, r], type === "wood-fence" ? WOOD_DARK : POST);
};

/** A trimmed hedge: a box of facets, lumpy but for its ends, which meet the next piece's. */
function hedge(random: () => number, length: number): PlantMesh {
    const b = new Builder(30, false);
    const dark: Rgb = [0.012, 0.038, 0.008];
    const light: Rgb = [0.052, 0.118, 0.02];
    const [nx, ny, nz] = [5, 4, 3];
    const height = 1.55;
    const { width } = BARRIER_TYPES.hedge;
    const points = new Map<string, Vec3>();
    const point = (i: number, j: number, k: number): Vec3 => {
        const key = `${i},${j},${k}`;
        let p = points.get(key);
        if (!p) {
            const end = i === 0 || i === nx;
            const lump = () => (end ? 0 : (random() - 0.5) * 0.13);
            const v = j / ny;
            // Narrower at the top, with rounded shoulders.
            const half = (width / 2) * (1 - v * 0.12 - (j === ny ? 0.12 : 0));
            p = [
                (i / nx - 0.5) * length + lump(),
                -0.35 + v * (height + 0.35) - (j === ny && (k === 0 || k === nz) ? 0.1 : 0) + (j > 0 ? lump() : 0),
                (k / nz - 0.5) * 2 * half + lump(),
            ];
            points.set(key, p);
        }
        return p;
    };
    const quad = (p: Vec3, q: Vec3, r: Vec3, s: Vec3) => {
        for (const t of [[p, q, r], [p, r, s]] as [Vec3, Vec3, Vec3][]) {
            const tone = (random() - 0.5) * 0.4;
            const shade = (v: Vec3): Rgb => {
                const m = Math.max(0, Math.min(1, 0.12 + (v[1] / height) * 0.6 + tone));
                return [0, 1, 2].map((c) => dark[c]! + (light[c]! - dark[c]!) * m) as Rgb;
            };
            b.triangle(t, [shade(t[0]), shade(t[1]), shade(t[2])]);
        }
    };
    for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
            quad(point(i, j, nz), point(i + 1, j, nz), point(i + 1, j + 1, nz), point(i, j + 1, nz));
            quad(point(i + 1, j, 0), point(i, j, 0), point(i, j + 1, 0), point(i + 1, j + 1, 0));
        }
        for (let k = 0; k < nz; k++) quad(point(i, ny, k), point(i, ny, k + 1), point(i + 1, ny, k + 1), point(i + 1, ny, k));
    }
    for (let j = 0; j < ny; j++)
        for (let k = 0; k < nz; k++) {
            quad(point(nx, j, k), point(nx, j + 1, k), point(nx, j + 1, k + 1), point(nx, j, k + 1));
            quad(point(0, j, k), point(0, j, k + 1), point(0, j + 1, k + 1), point(0, j + 1, k));
        }
    return b.build();
}

/** A panel's mesh, centered on the origin along x, on y = 0. */
export function panelMesh(type: BarrierType, variant = 0): PlantMesh {
    const { piece } = BARRIER_TYPES[type];
    const random = mulberry32(311 + variant * 17);
    if (type === "hedge") return hedge(random, piece);
    const b = new Builder(1, false);
    fencePost(b, -piece / 2, type);
    if (type === "wood-fence")
        for (const y of [0.35, 0.72, 1.09]) {
            const slant = (random() - 0.5) * 0.05;
            box(b, [-piece / 2, y - 0.065, 0.05], [piece / 2, y + 0.065, 0.1], WOOD, slant);
        }
    else for (const y of [0.3, 0.58, 0.86, 1.14]) box(b, [-piece / 2, y - 0.012, -0.012], [piece / 2, y + 0.012, 0.012], WIRE);
    return b.build();
}

/** What ends a run: a post, or for a hedge a rounded bush the height of it. */
export function postMesh(type: BarrierType): PlantMesh {
    if (type === "hedge") {
        const b = new Builder(30, false);
        b.leaves([0, 0.72, 0], [0.56, 0.86, 0.56], [0.012, 0.038, 0.008], [0.05, 0.112, 0.019], mulberry32(5), 0.12);
        return b.build();
    }
    const b = new Builder(1, false);
    fencePost(b, 0, type);
    return b.build();
}

/** A barred steel farm gate between two stout posts, centered along x. */
export function gateMesh(): PlantMesh {
    const b = new Builder(1, false);
    const half = GATE_LENGTH / 2;
    for (const x of [-half + 0.12, half - 0.12]) box(b, [x - 0.12, -0.5, -0.12], [x + 0.12, 1.55, 0.12], WOOD_DARK);
    const [left, right] = [-half + 0.32, half - 0.32];
    for (const y of [0.25, 0.47, 0.69, 0.91, 1.2]) box(b, [left, y - 0.028, -0.028], [right, y + 0.028, 0.028], GATE_STEEL);
    for (const x of [left, 0, right]) box(b, [x - 0.03, 0.22, -0.035], [x + 0.03, 1.23, 0.035], GATE_STEEL);
    box(b, [left, 0.22, -0.02], [0, 0.28, 0.02], GATE_STEEL, 0.92);
    return b.build();
}
