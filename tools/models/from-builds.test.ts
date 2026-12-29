import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { buildRig } from "../../src/vehicles";
import type { V3 } from "./shapes";
import { simplify } from "./simplify";

const TANDEM = ["Wheel_Front_L", "Wheel_Front_R", "Wheel_Rear_L", "Wheel_Rear_R", "Hitch"];
const SINGLE = ["Wheel_L", "Wheel_R", "Hitch"];
const TRIPLE = ["Wheel_Middle_L", "Wheel_Middle_R", ...TANDEM];
/** A boom of three sections on each side, or of those that are named. */
const boom = (...sections: string[]) => ["Boom_Frame", ...["L", "R"].flatMap((side) => ["", ...sections].map((section) => `Boom_${side}${section}`))];
/** What the game needs of each model from 3D Builds: its size in meters, its lowest point, its most kilobytes, and the parts it turns. */
const MODELS: [file: string, size: V3, bottom: number, kilobytes: number, nodes: string[]][] = [
    ["manure-spreader", [2.55, 2.6, 8.9], 0, 400, ["Beater_L", "Beater_R", "Wheel_L", "Wheel_R", "Hitch"]],
    ["water-tanker", [3.27, 3.01, 8], 0, 700, [...boom("_Mid", "_Tip"), ...TANDEM]],
    ["mower", [3.37, 1.53, 5.44], 0, 400, ["Reel", "Wheel_L", "Wheel_R", "Hitch"]],
    ["feed-mixer", [2.5, 2.8, 5.56], 0, 400, ["Auger", "Wheel_L", "Wheel_R", "Hitch"]],
    ["straw-blower", [2.4, 3.18, 5.74], 0, 400, ["Chute", "Wheel_L", "Wheel_R", "Hitch"]],
    ["milk-tanker", [2.48, 2.81, 8.41], 0, 400, TANDEM],
    ["livestock-trailer", [2.55, 2.91, 8.79], 0, 400, ["Ramp", ...TANDEM]],
    ["trailer-small", [2.3, 2.34, 5.28], 0, 300, ["Bed", "Tailgate", ...SINGLE]],
    ["trailer-large", [2.68, 2.69, 9.53], 0, 500, ["Bed", "Tailgate", ...TRIPLE]],
    ["mower-small", [2.34, 1.31, 2.5], 0.02, 200, ["Reel", "Hitch"]],
    ["mower-large", [4.82, 3.54, 6.95], 0, 400, ["Reel", "Reel_L", "Reel_R", "Wing_L", "Wing_R", ...SINGLE]],
    ["sprayer-self-small", [3.3, 3.38, 6.52], 0, 700, [...boom("_Mid", "_Tip"), ...TANDEM.slice(0, 4)]],
    ["sprayer-self-large", [3.32, 3.88, 8.97], 0, 750, [...boom("_Mid", "_Tip"), ...TANDEM.slice(0, 4)]],
    ["water-tanker-small", [2.93, 3.02, 6.27], 0, 400, [...boom("_Mid"), ...SINGLE]],
    ["water-tanker-large", [3.27, 3.27, 10.2], 0, 750, [...boom("_Mid", "_Tip"), ...TRIPLE]],
    ["feed-mixer-small", [2.31, 2.36, 4.17], 0, 400, ["Auger", ...SINGLE]],
    ["feed-mixer-large", [2.48, 2.98, 7.88], 0, 500, ["Auger_Front", "Auger_Rear", ...TANDEM]],
    ["straw-blower-small", [2.04, 2.33, 5.05], 0, 400, ["Chute", ...SINGLE]],
    ["straw-blower-large", [2.5, 3.24, 8.77], 0, 400, ["Chute", ...TANDEM]],
    ["milk-tanker-small", [2.2, 2.51, 5.18], 0, 400, SINGLE],
    ["milk-tanker-large", [2.48, 3.07, 10.38], 0, 500, TRIPLE],
    ["livestock-trailer-small", [2.01, 2.64, 5.2], 0, 400, ["Ramp", ...SINGLE]],
    ["livestock-trailer-large", [2.58, 3.06, 11.5], 0, 500, ["Ramp", ...TRIPLE]],
    ["manure-spreader-small", [2.32, 2.13, 6.33], 0, 400, ["Beater_L", "Beater_R", ...SINGLE]],
    ["manure-spreader-large", [2.56, 2.9, 10.46], 0, 500, ["Beater_L", "Beater_R", ...TANDEM]],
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
