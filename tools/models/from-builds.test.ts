import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { buildRig } from "../../src/vehicles";
import type { V3 } from "./shapes";
import { simplify } from "./simplify";

const TANDEM = ["Wheel_Front_L", "Wheel_Front_R", "Wheel_Rear_L", "Wheel_Rear_R", "Hitch"];
/** What the game needs of each model from 3D Builds: its size in meters, its lowest point, its most kilobytes, and the parts it turns. */
const MODELS: [file: string, size: V3, bottom: number, kilobytes: number, nodes: string[]][] = [
    ["manure-spreader", [2.55, 2.6, 8.9], 0, 400, ["Beater_L", "Beater_R", "Wheel_L", "Wheel_R", "Hitch"]],
    ["water-tanker", [3.27, 3.01, 8], 0, 700, [...["Frame", "L", "L_Mid", "L_Tip", "R", "R_Mid", "R_Tip"].map((name) => `Boom_${name}`), ...TANDEM]],
    ["mower", [3.37, 1.53, 5.44], 0, 400, ["Reel", "Wheel_L", "Wheel_R", "Hitch"]],
    ["feed-mixer", [2.5, 2.8, 5.56], 0, 400, ["Auger", "Wheel_L", "Wheel_R", "Hitch"]],
    ["straw-blower", [2.4, 3.18, 5.74], 0, 400, ["Chute", "Wheel_L", "Wheel_R", "Hitch"]],
    ["milk-tanker", [2.48, 2.81, 8.41], 0, 400, TANDEM],
    ["livestock-trailer", [2.55, 2.91, 8.79], 0, 400, ["Ramp", ...TANDEM]],
    ["pallet", [1.2, 1.14, 0.8], 0, 40, []],
    ["seed-silo", [6, 8.56, 6], -1, 300, []],
    ["fertilizer-silo", [5, 11.03, 5.1], -1, 300, []],
    ["liquid-tank", [5, 6.1, 5.19], -1, 300, []],
    ["water-tank", [6, 5.4, 6.19], -1, 400, []],
    ["water-pump", [3, 4.48, 3.37], -1, 100, []],
    ["sprinkler", [1.76, 2.9, 1.88], -1, 100, ["Gun"]],
    ["seed-plant", [16, 12.85, 12.35], -1, 400, []],
    ["grain-mill", [14.1, 14.56, 12.32], -1, 400, []],
    ["dairy", [16.1, 10.2, 12.35], -1, 400, []],
    ["spinnery", [16, 13.9, 12], -1, 400, []],
    ["butcher", [14.24, 9.01, 12.2], -1, 400, []],
    ["cattle-barn", [28, 7.6, 13], -1, 400, []],
    ["sheep-barn", [18.04, 6.25, 10], -1, 400, []],
    ["pigsty", [20, 6.78, 11.05], -1, 400, []],
    ["manure-store", [10.04, 3.07, 8.02], -1, 100, ["Heap"]],
    ["cow", [0.79, 1.55, 2.72], 0, 60, []],
    ["sheep", [0.59, 1.01, 1.53], 0, 40, []],
    ["pig", [0.51, 0.87, 1.85], 0, 40, []],
];

test.each(MODELS)("%s has its size, stands where it should and has its parts", async (file, size, bottom, kilobytes, names) => {
    const url = new URL(`../../public/models/${file}.glb`, import.meta.url);
    expect(Bun.file(url).size / 1024).toBeLessThan(kilobytes);
    const { nodes, meshes, instances } = await loadGltf(url);
    const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    const origin = (index: number): number[] => {
        const { parent, translation } = nodes[index]!;
        return parent < 0 ? [...translation] : origin(parent).map((v, i) => v + translation[i]!);
    };
    for (const { mesh, nodeIndex } of instances) {
        const at = origin(nodeIndex);
        const { vertices } = meshes[mesh]!;
        for (let i = 0; i < vertices.length; i += 8)
            for (let k = 0; k < 3; k++) {
                low[k] = Math.min(low[k]!, vertices[i + k]! + at[k]!);
                high[k] = Math.max(high[k]!, vertices[i + k]! + at[k]!);
            }
    }
    size.forEach((v, k) => expect(Math.abs(high[k]! - low[k]! - v)).toBeLessThan(0.1));
    expect(Math.abs(low[1]! - bottom)).toBeLessThan(0.03);
    const found = buildRig({ nodes, primitives: [] }).nodes;
    expect(found.map((node) => node.name).filter((name) => name !== "Body" && found[0]!.name !== name).sort()).toEqual([...names].sort());
    // The eye of a drawbar is where tractors have their pin.
    const hitch = found.find((node) => node.name === "Hitch");
    if (hitch) expect(hitch.translation[1]).toBeCloseTo(0.49, 3);
    expect(hitch !== undefined).toBe(names.some((name) => name.startsWith("Wheel")));
});

test("simplifying keeps a box a box", () => {
    // A box with each side cut into 6 × 6 squares.
    const n = 6;
    const triangles: [V3, V3, V3][] = [];
    for (let axis = 0; axis < 3; axis++)
        for (const side of [0, 1])
            for (let i = 0; i < n; i++)
                for (let j = 0; j < n; j++) {
                    const at = (u: number, v: number): V3 => {
                        const p: V3 = [0, 0, 0];
                        [p[axis], p[(axis + 1) % 3], p[(axis + 2) % 3]] = [side, u / n, v / n];
                        return p;
                    };
                    const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
                    triangles.push(...((side ? [[a, b, c], [a, c, d]] : [[a, c, b], [a, d, c]]) as [V3, V3, V3][]));
                }
    const volume = (mesh: [V3, V3, V3][]) => mesh.reduce((sum, [a, b, c]) => sum + (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6, 0);
    const less = simplify(triangles, 0.001);
    expect(triangles).toHaveLength(432);
    expect(less).toHaveLength(12);
    expect(volume(less)).toBeCloseTo(1, 6);
});
