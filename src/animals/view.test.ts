import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import type { Animal } from "../vehicles/cargo";
import { buildRig, type RigNode } from "../vehicles/vehicle";
import { BARNS, ManureStore } from "./buildings";
import { SPOTS, type Stand, standsAt } from "./spots";

/** Half the width of each animal, and how far it reaches back and forward from where it stands. */
const SIZES: Record<Animal, [half: number, back: number, front: number]> = { cattle: [0.4, 1.17, 1.54], sheep: [0.3, 0.7, 0.82], pigs: [0.25, 0.85, 1] };

const corners = (animal: Animal, { x, z, heading }: Stand) => {
    const [half, back, front] = SIZES[animal];
    const [s, c] = [Math.sin(heading), Math.cos(heading)];
    return ([[-half, -back], [half, -back], [half, front], [-half, front]] as const).map(([a, b]) => [x + a * c + b * s, z - a * s + b * c] as const);
};

/** How deep two outlines are in each other, in meters: 0 or less when they are apart. */
function overlap(a: (readonly [number, number])[], b: (readonly [number, number])[]): number {
    let least = Infinity;
    for (const shape of [a, b])
        for (let i = 0; i < 2; i++) {
            const [dx, dz] = [shape[i + 1]![0] - shape[i]![0], shape[i + 1]![1] - shape[i]![1]];
            const l = Math.hypot(dx, dz);
            const span = (points: typeof a) => points.map(([x, z]) => (x * dx + z * dz) / l);
            const [p, q] = [span(a), span(b)];
            least = Math.min(least, Math.max(...p) - Math.min(...q), Math.max(...q) - Math.min(...p));
        }
    return least;
}

test("animals stand and walk in their barn and out of each other", () => {
    for (const Barn of BARNS) {
        const { animal, width, depth, type } = new Barn();
        const all = SPOTS[animal].length;
        expect(all).toBeLessThanOrEqual(type.places);
        expect(standsAt(animal, 3, 0)).toHaveLength(3);
        for (let time = 0; time < 200; time += 1.3) {
            const outlines = standsAt(animal, all, time).map((stand) => corners(animal, stand));
            for (const [x, z] of outlines.flat()) {
                expect(Math.abs(x)).toBeLessThan(width / 2);
                expect(Math.abs(z)).toBeLessThan(depth / 2);
            }
            for (const [i, a] of outlines.entries()) for (const b of outlines.slice(i + 1)) expect(overlap(a, b)).toBeLessThan(0.12);
        }
    }
});

test("those that walk go there and back, without a jump", () => {
    for (const animal of Object.keys(SPOTS) as Animal[]) {
        const walked = new Set<number>();
        let before = standsAt(animal, 99, 0);
        for (let time = 0.1; time < 150; time += 0.1) {
            const now = standsAt(animal, 99, time);
            for (const [i, { x, heading }] of now.entries()) {
                expect(Math.abs(x - before[i]!.x)).toBeLessThan(0.04);
                expect(Math.abs(Math.sin((heading - before[i]!.heading) / 2))).toBeLessThan(0.12);
                if (x !== before[i]!.x) walked.add(i);
            }
            before = now;
        }
        expect(walked.size).toBe(SPOTS[animal].filter(({ to }) => to !== undefined).length);
    }
});

test("each animal's model is as big as its places are made for, with its feet on the ground", async () => {
    for (const [animal, file] of [["cattle", "cow"], ["sheep", "sheep"], ["pigs", "pig"]] as const) {
        const { meshes } = await loadGltf(new URL(`../../public/models/${file}.glb`, import.meta.url));
        const points = meshes.flatMap(({ vertices }) => Array.from({ length: vertices.length / 8 }, (_, i) => [...vertices.subarray(i * 8, i * 8 + 3)]));
        const [half, back, front] = SIZES[animal];
        const of = (axis: number) => points.map((p) => p[axis]!);
        expect(Math.min(...of(1))).toBeCloseTo(0, 1);
        expect(Math.max(...of(0))).toBeLessThan(half + 0.06);
        expect(-Math.min(...of(2))).toBeLessThan(back + 0.06);
        expect(Math.max(...of(2))).toBeLessThan(front + 0.06);
    }
});

test("the heap in a manure store is as high as it is full", async () => {
    const { nodes } = await loadGltf(new URL("../../public/models/manure-store.glb", import.meta.url));
    const heap = buildRig({ nodes, primitives: [] }).nodes.find(({ name }) => name === "Heap")!;
    const store = new ManureStore();
    const high = () => (store as unknown as { nodeScale(node: RigNode): [number, number, number] }).nodeScale(heap)[1];
    expect(high()).toBeCloseTo(0, 2);
    store.putIn("manure", store.capacityOf("manure") / 2);
    const half = high();
    store.putIn("manure", store.capacityOf("manure") / 2);
    expect(high()).toBeCloseTo(2 * half, 6);
    expect(store.stale).toBe(true);
});
