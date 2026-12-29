/**
 * Low-poly solids, gathered by part and paint, and written as a GLB. The frame is that of the game's vehicles: meters,
 * x to the left, y up from the ground, z forward.
 */

export type V3 = [number, number, number];
/** sRGB color, e.g. 0xb8211c, and how rough and metallic it is */
export interface Paint {
    name: string;
    color: number;
    rough: number;
    metal: number;
}
export const paint = (name: string, color: number, rough = 0.58, metal = 0): Paint => ({ name, color, rough, metal });

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => {
    const l = Math.hypot(...a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
};

/** Faces that meet at less than this look like one curved surface. */
const CREASE = Math.cos((38 * Math.PI) / 180);

/** A rectangle with rounded corners about (0, 0), as points around it. */
export function rounded(w: number, h: number, r: number, steps = 3): [number, number][] {
    const points: [number, number][] = [];
    for (const [q, sx, sy] of [[0, 1, 1], [1, -1, 1], [2, -1, -1], [3, 1, -1]] as const)
        for (let i = 0; i <= steps; i++) {
            const a = ((q + i / steps) * Math.PI) / 2;
            points.push([sx * (w / 2 - r) + Math.cos(a) * r, sy * (h / 2 - r) + Math.sin(a) * r]);
        }
    return points;
}

/** A piece of a model that moves on its own, with its solids in its own frame. */
export class Part {
    readonly name: string;
    readonly at: V3;
    readonly children: Part[] = [];
    readonly paints = new Map<Paint, { positions: number[]; normals: number[]; indices: number[] }>();

    constructor(name: string, at: V3 = [0, 0, 0]) {
        this.name = name;
        this.at = at;
    }

    part(name: string, at: V3): Part {
        const child = new Part(name, at);
        this.children.push(child);
        return child;
    }

    /** A closed solid from triangles, turned right side out, smooth over edges whose faces turn less than `crease`, a cosine. */
    solid(paint: Paint, triangles: [V3, V3, V3][], crease = CREASE): this {
        const volume = triangles.reduce((sum, [a, b, c]) => sum + dot(a, cross(b, c)), 0);
        const faces = (volume < 0 ? triangles.map(([a, b, c]): [V3, V3, V3] => [a, c, b]) : triangles)
            .map((points) => ({ points, area: cross(sub(points[1], points[0]), sub(points[2], points[0])) }))
            .filter(({ area }) => Math.hypot(...area) > 1e-10)
            .map(({ points, area }) => ({ points, area, normal: unit(area) }));
        const key = (p: V3) => p.map((v) => Math.round(v * 1e5)).join();
        const at = new Map<string, typeof faces>();
        for (const face of faces) for (const p of face.points) at.set(key(p), [...(at.get(key(p)) ?? []), face]);
        const mesh = this.paints.get(paint) ?? { positions: [], normals: [], indices: [] };
        this.paints.set(paint, mesh);
        const made = new Map<string, number>();
        for (const face of faces)
            for (const p of face.points) {
                let normal: V3 = [0, 0, 0];
                for (const other of at.get(key(p))!) if (dot(other.normal, face.normal) > crease) normal = add(normal, other.area);
                normal = unit(normal);
                const id = `${key(p)}/${normal.map((v) => Math.round(v * 100)).join()}`;
                let index = made.get(id);
                if (index === undefined) {
                    index = mesh.positions.length / 3;
                    made.set(id, index);
                    mesh.positions.push(...p);
                    mesh.normals.push(...normal);
                }
                mesh.indices.push(index);
            }
        return this;
    }

    /** A skin over rings with the same number of points, closed at both ends, or joined into a loop. */
    loft(paint: Paint, rings: V3[][], loop = false): this {
        const triangles: [V3, V3, V3][] = [];
        const n = rings[0]!.length;
        for (let i = 0; i < rings.length - (loop ? 0 : 1); i++) {
            const [a, b] = [rings[i]!, rings[(i + 1) % rings.length]!];
            for (let k = 0; k < n; k++) {
                const l = (k + 1) % n;
                triangles.push([a[k]!, a[l]!, b[l]!], [a[k]!, b[l]!, b[k]!]);
            }
        }
        if (!loop)
            for (const [ring, flip] of [[rings[0]!, true], [rings.at(-1)!, false]] as const) {
                const middle = ring.reduce<V3>((m, p) => add(m, p, 1 / n), [0, 0, 0]);
                for (let k = 0; k < n; k++) triangles.push(flip ? [middle, ring[(k + 1) % n]!, ring[k]!] : [middle, ring[k]!, ring[(k + 1) % n]!]);
            }
        return this.solid(paint, triangles);
    }

    box(paint: Paint, [x, y, z]: V3, [w, h, d]: V3): this {
        const ring = (dz: number): V3[] => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([sx, sy]) => [x + (sx! * w) / 2, y + (sy! * h) / 2, z + dz]);
        return this.loft(paint, [ring(-d / 2), ring(d / 2)]);
    }

    /** A flat shape in the y-z plane, `w` thick about x. */
    plate(paint: Paint, x: number, w: number, outline: readonly (readonly [y: number, z: number])[]): this {
        const ring = (dx: number): V3[] => outline.map(([y, z]) => [x + dx, y, z]);
        return this.loft(paint, [ring(-w / 2), ring(w / 2)]);
    }

    /** The direction across a line and the one square to both. */
    private sides(from: V3, to: V3): [V3, V3] {
        const along = unit(sub(to, from));
        const right = unit(cross(Math.abs(along[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0], along));
        return [right, cross(along, right)];
    }

    /** A square bar from one point to another: `w` across and `h` high. */
    bar(paint: Paint, from: V3, to: V3, w: number, h = w): this {
        const [right, up] = this.sides(from, to);
        const ring = (p: V3) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([a, b]) => add(add(p, right, (a! * w) / 2), up, (b! * h) / 2));
        return this.loft(paint, [ring(from), ring(to)]);
    }

    /** A round bar, or a cone with another radius at its end. */
    rod(paint: Paint, from: V3, to: V3, r: number, end = r, segments = 10): this {
        const [right, up] = this.sides(from, to);
        const ring = (p: V3, radius: number) =>
            Array.from({ length: segments }, (_, i) => {
                const a = (i / segments) * 2 * Math.PI;
                return add(add(p, right, Math.cos(a) * radius), up, Math.sin(a) * radius);
            });
        return this.loft(paint, [ring(from, r), ring(to, end)]);
    }

    /** A pipe or hose through points. */
    pipe(paint: Paint, points: readonly V3[], r: number, segments = 6): this {
        for (let i = 1; i < points.length; i++) this.rod(paint, points[i - 1]!, points[i]!, r, r, segments);
        return this;
    }

    /** A shape turned about a line through `at`: rings of radius r at `t` along it. With `loop` the profile closes on itself. */
    turned(paint: Paint, at: V3, axis: "x" | "y" | "z", profile: readonly (readonly [r: number, t: number])[], segments = 20, loop = false): this {
        const rings = profile.map(([r, t]) =>
            Array.from({ length: segments }, (_, i): V3 => {
                const a = (i / segments) * 2 * Math.PI;
                const [u, v] = [Math.cos(a) * r, Math.sin(a) * r];
                return axis === "x" ? [at[0] + t, at[1] + u, at[2] + v] : axis === "y" ? [at[0] + v, at[1] + t, at[2] + u] : [at[0] + u, at[1] + v, at[2] + t];
            }),
        );
        return this.loft(paint, rings, loop);
    }

    /** An open-topped bin: rectangles [width, depth, middle z] at heights from the bottom up, with walls. */
    bin(paint: Paint, x: number, levels: readonly { y: number; w: number; d: number; z: number }[], wall = 0.04): this {
        const ring = ({ y, w, d, z }: (typeof levels)[number], inset: number, up = 0): V3[] =>
            rounded(w - 2 * inset, d - 2 * inset, 0.06, 2).map(([a, b]) => [x + a, y + up, z + b]);
        return this.loft(paint, [...levels.map((level) => ring(level, 0)), ...[...levels].reverse().map((level, i) => ring(level, wall, i === levels.length - 1 ? wall : 0))]);
    }
}

export interface WheelLook {
    radius: number;
    width: number;
    rim: number;
    tyre: Paint;
    disc: Paint;
    hub: Paint;
    /** treads on each side */
    lugs?: number;
}

/** A wheel about its own middle, its hub to the outside: `side` 1 on the left, -1 on the right. */
export function wheel(part: Part, side: 1 | -1, { radius: r, width: w, rim, tyre, disc, hub, lugs = 16 }: WheelLook): void {
    const h = w / 2;
    const tread = r - 0.035;
    part.turned(tyre, [0, 0, 0], "x", [[rim, -h * 0.86], [rim + (r - rim) * 0.5, -h], [tread - 0.03, -h * 0.94], [tread, -h * 0.72], [tread, h * 0.72], [tread - 0.03, h * 0.94], [rim + (r - rim) * 0.5, h], [rim, h * 0.86]], 28, true);
    for (let i = 0; i < lugs; i++)
        for (const s of [-1, 1]) {
            const a = ((i + (s > 0 ? 0.5 : 0)) / lugs) * 2 * Math.PI;
            const b = a + 0.5 / Math.max(1, lugs / 12);
            const on = (x: number, angle: number, radius: number): V3 => [x, Math.cos(angle) * radius, Math.sin(angle) * radius];
            part.bar(tyre, on(s * 0.01, b, r - 0.022), on(s * h * 0.93, a, r - 0.034), 0.045, 0.045);
        }
    // The dish of the rim, set in from the outside.
    part.turned(disc, [0, 0, 0], "x", [[rim + 0.012, -h * 0.84], [rim + 0.012, h * 0.84], [rim - 0.035, h * 0.84], [rim - 0.05, side * h * 0.2 + 0.02], [rim - 0.05, side * h * 0.2 - 0.02], [rim - 0.035, -h * 0.84]], 24, true);
    part.turned(disc, [0, 0, 0], "x", [[rim - 0.03, side * h * 0.12], [rim * 0.45, side * h * 0.42], [rim * 0.42, side * h * 0.42 + side * 0.02], [rim - 0.03, side * h * 0.12 + side * 0.03]], 24, true);
    part.turned(hub, [0, 0, 0], "x", [[rim * 0.46, side * h * 0.3], [rim * 0.46, side * h * 0.48], [rim * 0.24, side * h * 0.5], [rim * 0.22, side * h * 0.8]], 14);
    for (let i = 0; i < 8; i++) {
        const a = (i / 8) * 2 * Math.PI;
        const [y, z] = [Math.cos(a) * rim * 0.36, Math.sin(a) * rim * 0.36];
        part.rod(hub, [side * h * 0.46, y, z], [side * (h * 0.5 + 0.025), y, z], 0.016, 0.016, 5);
    }
}

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

/** A glTF and its data as one binary file. */
function pack(json: { buffers: { byteLength: number }[] }, chunks: Uint8Array[]): Uint8Array {
    const size = json.buffers[0]!.byteLength;
    let text = JSON.stringify(json);
    text += " ".repeat((4 - (Buffer.byteLength(text) % 4)) % 4);
    const head = Buffer.alloc(20);
    head.write("glTF", 0);
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(28 + Buffer.byteLength(text) + size, 8);
    head.writeUInt32LE(Buffer.byteLength(text), 12);
    head.write("JSON", 16);
    const body = Buffer.alloc(8);
    body.writeUInt32LE(size, 0);
    body.write("BIN\0", 4);
    return Buffer.concat([head, Buffer.from(text), body, ...chunks]);
}

/** The parts as a binary glTF: a node each, with a primitive for each of its paints. */
export function glb(name: string, root: Part): Uint8Array {
    const nodes: Record<string, unknown>[] = [{ name, children: [1] }];
    const meshes: unknown[] = [];
    const materials: unknown[] = [];
    const paints: Paint[] = [];
    const accessors: unknown[] = [];
    const bufferViews: unknown[] = [];
    const chunks: Uint8Array[] = [];
    let size = 0;
    const store = (data: Float32Array | Uint16Array | Uint32Array, type: "VEC3" | "SCALAR", target: number, bounds?: { min: number[]; max: number[] }) => {
        const bytes = new Uint8Array(Math.ceil(data.byteLength / 4) * 4);
        bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
        bufferViews.push({ buffer: 0, byteOffset: size, byteLength: data.byteLength, target });
        const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint16Array ? 5123 : 5125;
        accessors.push({ bufferView: bufferViews.length - 1, componentType, count: data.length / (type === "VEC3" ? 3 : 1), type, ...bounds });
        chunks.push(bytes);
        size += bytes.length;
        return accessors.length - 1;
    };
    const material = (paint: Paint) => {
        let i = paints.indexOf(paint);
        if (i >= 0) return i;
        i = paints.push(paint) - 1;
        const rgb = [16, 8, 0].map((shift) => Number(linear(((paint.color >> shift) & 255) / 255).toFixed(5)));
        materials.push({ name: paint.name, pbrMetallicRoughness: { baseColorFactor: [...rgb, 1], roughnessFactor: paint.rough, metallicFactor: paint.metal } });
        return i;
    };
    const place = (part: Part): number => {
        const node: Record<string, unknown> = { name: part.name, translation: part.at };
        const index = nodes.push(node) - 1;
        if (part.paints.size) {
            const primitives = [...part.paints].map(([paint, { positions, normals, indices }]) => {
                const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
                const points = new Float32Array(positions);
                points.forEach((v, i) => {
                    bounds.min[i % 3] = Math.min(bounds.min[i % 3]!, v);
                    bounds.max[i % 3] = Math.max(bounds.max[i % 3]!, v);
                });
                const wide = points.length / 3 > 65535;
                return {
                    attributes: { POSITION: store(points, "VEC3", 34962, bounds), NORMAL: store(new Float32Array(normals), "VEC3", 34962) },
                    indices: store(wide ? new Uint32Array(indices) : new Uint16Array(indices), "SCALAR", 34963),
                    material: material(paint),
                };
            });
            node.mesh = meshes.push({ name: part.name, primitives }) - 1;
        }
        if (part.children.length) node.children = part.children.map(place);
        return index;
    };
    place(root);
    const json = { asset: { version: "2.0", generator: "tools/models" }, scene: 0, scenes: [{ nodes: [0] }], nodes, meshes, materials, accessors, bufferViews, buffers: [{ byteLength: size }] };
    return pack(json, chunks);
}

interface Gltf {
    nodes: { mesh?: number; children?: number[]; name: string }[];
    meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number }[] }[];
    materials: unknown[];
    accessors: { bufferView: number }[];
    bufferViews: { byteOffset?: number }[];
    buffers: { byteLength: number }[];
}

const open = (file: Uint8Array): { json: Gltf; data: Uint8Array } => {
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const text = view.getUint32(12, true);
    return { json: JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + text))), data: file.subarray(28 + text, 28 + text + view.getUint32(20 + text, true)) };
};

/** A model that is there already with a part more on its `Body`. */
export function withPart(file: Uint8Array, name: string, part: Part): Uint8Array {
    const { json, data } = open(file);
    const more = open(glb(name, part));
    const start = Math.ceil(data.length / 4) * 4;
    const at = { node: json.nodes.length, mesh: json.meshes.length, material: json.materials.length, accessor: json.accessors.length, view: json.bufferViews.length };
    // Its first node only names it.
    json.nodes.push(...more.json.nodes.slice(1).map((node) => ({ ...node, ...(node.mesh !== undefined && { mesh: node.mesh + at.mesh }), ...(node.children && { children: node.children.map((i) => i - 1 + at.node) }) })));
    (json.nodes.find((node) => node.name === "Body")!.children ??= []).push(at.node);
    json.nodes[0]!.name = name;
    json.meshes.push(...more.json.meshes.map((mesh) => ({
        ...mesh,
        primitives: mesh.primitives.map(({ attributes, indices, material }) => ({
            attributes: Object.fromEntries(Object.entries(attributes).map(([key, i]) => [key, i + at.accessor])),
            indices: indices + at.accessor,
            material: material + at.material,
        })),
    })));
    json.materials.push(...more.json.materials);
    json.accessors.push(...more.json.accessors.map((a) => ({ ...a, bufferView: a.bufferView + at.view })));
    json.bufferViews.push(...more.json.bufferViews.map((v) => ({ ...v, byteOffset: (v.byteOffset ?? 0) + start })));
    json.buffers = [{ byteLength: start + more.data.length }];
    return pack(json, [data, new Uint8Array(start - data.length), more.data]);
}
