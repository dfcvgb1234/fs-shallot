import { readdir } from "node:fs/promises";
import { glb, type Paint, paint, Part, type V3 } from "./shapes";
import { simplify } from "./simplify";

// Writes the models designed in 3D Builds: `bun tools/models/from-builds.ts <folder> [file …]`. The folder holds what the
// 3D Builds command exports for each design in tools/models/builds: `… <project> --only cow.asm --built <folder>/cow.json`,
// with a copy of machines/, buildings/ or animals/ as the project.

interface Built {
    bodies: { id: string; shape: string; matrix: number[]; color: string; material: string }[];
    shapes: Record<string, { positions: string; indices: string }>;
}

/** How rough and metallic each material looks. */
const FINISH: Record<string, [rough: number, metal: number]> = {
    "Galvanized steel": [0.45, 0.3],
    "304 stainless": [0.3, 0.4],
    Rubber: [0.95, 0],
    Polyethylene: [0.5, 0],
    Polycarbonate: [0.4, 0],
    Glass: [0.12, 0.1],
    "Coated sheet steel": [0.6, 0.05],
    Concrete: [0.9, 0],
    Brick: [0.9, 0],
    Timber: [0.85, 0],
    "Modelled animal": [0.9, 0],
    "Loose material": [1, 0],
};

/** How far a simplified surface may lie from the design, in meters, and the sharpest edge that is drawn smooth, a cosine. */
const MACHINE = [0.002, undefined] as const;
const ANIMAL = [0.012, 0] as const;

const SOURCES = new URL("./builds/", import.meta.url);
/** Partdown is in mm with z up and the front toward -y; the game is in meters with y up and the front toward +z. */
const place = (x: number, y: number, z: number): V3 => [x / 1000, z / 1000, -y / 1000];
const words = (name: string) => name.split("_").map((word) => word[0]!.toUpperCase() + word.slice(1)).join("_");
/** Sections of a boom hang on the one before, a tailgate on its bed, and what turns on a wing on that wing. */
const parent = (name: string, all: ReadonlyMap<string, V3>) =>
    [name.replace(/_tip$/, "_mid"), name.replace(/_(mid|tip)$/, ""), /^boom_[lr]/.test(name) ? "boom_frame" : "", name === "tailgate" ? "bed" : "", name.replace(/^reel_/, "wing_")].find((other) => other !== name && all.has(other));

/** One design as a tree of parts: a node for each frame `node_…` of its assembly, with the bodies named after it. */
export function assemble(source: string, built: Built): Part {
    const at = new Map<string, V3>();
    for (const [, name, inside] of source.matchAll(/frame node_(\w+) = place\(origin: \[([^\]]+)\]/g)) {
        const [x, y, z] = inside!.split(",").map((v) => Number.parseFloat(v));
        at.set(name!, place(x!, y!, z!));
    }
    const root = new Part("Body");
    const parts = new Map([["body", root]]);
    const part = (name: string): Part => {
        const known = parts.get(name);
        if (known) return known;
        const over = parent(name, at);
        const [own, base] = [at.get(name)!, over ? at.get(over)! : [0, 0, 0]];
        const made = part(over ?? "body").part(words(name), own.map((v, i) => Number((v - base[i]!).toFixed(5))) as V3);
        parts.set(name, made);
        return made;
    };
    for (const name of at.keys()) part(name);
    const paints = new Map<string, Paint>();
    for (const body of built.bodies) {
        const name = body.id.split("#")[1]!;
        const node = [...at.keys()].filter((key) => name.startsWith(`${key}_`)).sort((a, b) => b.length - a.length)[0] ?? "body";
        const shape = built.shapes[body.shape]!;
        const read = (text: string) => Uint8Array.from(Buffer.from(text, "base64")).buffer;
        const [points, indices] = [new Float32Array(read(shape.positions)), new Uint32Array(read(shape.indices))];
        const [m, origin] = [body.matrix, at.get(node)!];
        const point = (i: number): V3 => {
            const p = points.subarray(i * 3, i * 3 + 3);
            const to = (row: number) => m[row]! * p[0]! + m[row + 4]! * p[1]! + m[row + 8]! * p[2]! + m[row + 12]!;
            return place(to(0), to(1), to(2)).map((v, k) => v - origin[k]!) as V3;
        };
        const triangles = Array.from({ length: indices.length / 3 }, (_, i): [V3, V3, V3] => [point(indices[i * 3]!), point(indices[i * 3 + 1]!), point(indices[i * 3 + 2]!)]);
        const key = `${body.material} ${body.color}`;
        if (!paints.has(key)) paints.set(key, paint(key, Number.parseInt(body.color.slice(1), 16), ...(FINISH[body.material] ?? [0.58, 0])));
        const [slack, crease] = body.material === "Modelled animal" ? ANIMAL : MACHINE;
        parts.get(node)!.solid(paints.get(key)!, simplify(triangles, slack), crease);
    }
    return root;
}

if (import.meta.main) {
    const [folder, ...only] = process.argv.slice(2);
    if (!folder) throw new Error("Which folder holds the exports?");
    for (const file of (await readdir(SOURCES, { recursive: true })).filter((name) => name.endsWith(".asm.txt") && !name.endsWith("main.asm.txt"))) {
        const design = file.replace(/^.*\//, "").replace(".asm.txt", "");
        const export_ = Bun.file(`${folder}/${design}.json`);
        if ((only.length && !only.includes(design)) || !(await export_.exists())) continue;
        const source = await Bun.file(new URL(file, SOURCES)).text();
        const data = glb(source.match(/assembly "([^"]+)"/)![1]!, assemble(source, await export_.json()));
        const model = design.replaceAll("_", "-");
        await Bun.write(new URL(`../../public/models/${model}.glb`, import.meta.url), data);
        console.log(`${model}.glb  ${Math.round(data.length / 1024)} KB`);
    }
}
