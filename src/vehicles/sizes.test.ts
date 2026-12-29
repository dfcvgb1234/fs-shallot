import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { vehiclePrice } from "../economy/prices";
import { fitsIn, LargeCarport, LargeSpace } from "../structures";
import { buildRig, Implement, LargeDiscMower, Mower, RowCropTractor, SHOP, SmallDiscMower, TrackedTractor, Trailer, UtilityTractor, WaterTanker } from ".";
import { compose, multiply, type Pose, type Quat, type Vec3 } from "./rig";
import type { RigNode, Vehicle, VehicleCategory } from "./vehicle";

// The sizes that trailers, mowers and water tankers come in. Those for animals are checked in ../animals/manure.test.ts,
// what treats crops in ./treatment.test.ts.

const every = SHOP.map((Model) => new Model());
const of = (category: VehicleCategory) => every.filter((v) => v.category === category);
const tools = every.filter((v) => v instanceof Trailer || v instanceof Mower || v instanceof WaterTanker) as Implement[];

/** The corner nearest to the back, right and bottom of what is drawn, and the one opposite, with its parts where they are now. */
async function reach(tool: Vehicle, only = /./) {
    const gltf = await loadGltf(new URL(`../../public/${tool.asset}`, import.meta.url));
    const rig = buildRig({ nodes: gltf.nodes, primitives: [] });
    const moving = tool as unknown as { nodeMotion(node: RigNode): Quat | null; nodeShift(node: RigNode): Vec3 | null };
    const poses: Pose[] = [];
    for (const node of rig.nodes) {
        const [turn, shift] = [moving.nodeMotion(node), moving.nodeShift(node)];
        const local: Pose = { translation: node.translation.map((v, i) => v + (shift?.[i] ?? 0)) as Vec3, rotation: turn ? multiply(node.rotation, turn) : node.rotation, scale: node.scale };
        poses.push(node.parent < 0 ? local : compose(poses[node.parent]!, local));
    }
    const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
    for (const { mesh, node, nodeIndex } of gltf.instances) {
        if (!only.test(node)) continue;
        const { vertices } = gltf.meshes[mesh]!;
        for (let k = 0; k < vertices.length; k += 8)
            compose(poses[nodeIndex]!, { translation: [vertices[k]!, vertices[k + 1]!, vertices[k + 2]!], rotation: [0, 0, 0, 1], scale: 1 }).translation.forEach((v, i) => {
                low[i] = Math.min(low[i]!, v);
                high[i] = Math.max(high[i]!, v);
            });
    }
    const at = (name: string) => poses[rig.nodes.findIndex((node) => node.name === name)]?.translation;
    return { low, high, at, wheels: rig.nodes.flatMap((node, i) => (/^wheel/i.test(node.name) ? [poses[i]!.translation[2]] : [])) };
}

test("whatever comes in several sizes gets dearer from small to large", () => {
    for (const category of ["trailer", "self-propelled", "mower", "water-tanker", "feed-mixer", "straw-blower", "tanker", "livestock-trailer", "manure-spreader"] as const) {
        const costs = of(category).map((v) => vehiclePrice(v).cost);
        expect(costs).toHaveLength(3);
        expect(costs).toEqual([...new Set(costs)].sort((a, b) => a - b));
    }
});

test("trailers, mowers and water tankers are as big as their models, and fit a large space", async () => {
    expect(tools).toHaveLength(9);
    for (const tool of tools) {
        const { low, high, at, wheels } = await reach(tool);
        tool.drawbar.forEach((v, i) => expect(at("Hitch")![i]!).toBeCloseTo(v, 2));
        expect(wheels.length === 0).toBe(tool.mounted);
        if (wheels.length) expect(wheels.reduce((sum, z) => sum + z, 0) / wheels.length).toBeCloseTo(tool.axle, 1);
        expect(Math.abs(high[0]! - low[0]! - tool.width)).toBeLessThan(0.1);
        expect(Math.abs(high[1]! - tool.height)).toBeLessThan(0.1);
        // It stands with its middle in the middle of a space, so neither end may reach further than it says.
        expect(-low[2]!).toBeLessThan(tool.length / 2 + 0.1);
        for (const Type of [LargeSpace, LargeCarport]) expect(fitsIn(new Type(), tool)).toBe(true);
    }
});

test("small ones go behind any tractor, and a full large water tanker behind the strongest alone", () => {
    const pulls = (category: VehicleCategory) => (of(category) as Implement[]).map((tool) => [new UtilityTractor(), new RowCropTractor(), new TrackedTractor()].filter((t) => t.canTow(tool)).length);
    expect([pulls("trailer"), pulls("mower"), pulls("water-tanker")]).toEqual([[3, 3, 2], [3, 3, 2], [3, 2, 1]]);
});

test("a trailer's sides are lower than any combine's spout, and its load weighs what it may", () => {
    for (const trailer of of("trailer") as Trailer[]) {
        expect(trailer.height).toBeLessThan(2.75);
        expect(trailer.bed.capacity * 0.77).toBeGreaterThan(trailer.cargoCapacity * 0.9);
        expect(trailer.bed.capacity * 0.77).toBeLessThan(trailer.cargoCapacity * 1.001);
    }
});

test("the wings of the large mower lie down to its cutting width, with their reels as low as the middle one, and stand up again", async () => {
    const mower = new LargeDiscMower();
    const wings = /^(Wing|Reel)_[LR]/;
    const folded = await reach(mower, wings);
    expect(folded.high[0]! - folded.low[0]!).toBeLessThan(mower.width + 0.05);
    mower.unfold = true;
    for (let i = 0; i < 600 && !mower.ready; i++) mower.advance(0.05);
    const open = await reach(mower, wings);
    expect(Math.abs(open.high[0]! - open.low[0]! - mower.cuttingWidth)).toBeLessThan(0.4);
    expect(open.high[1]!).toBeLessThan(1.2);
    expect(open.low[1]!).toBeGreaterThan(-0.03);
    const [left, middle, right] = ["Reel_L", "Reel", "Reel_R"].map((name) => open.at(name)!);
    for (const reel of [left!, right!]) for (const i of [1, 2]) expect(reel[i]!).toBeCloseTo(middle![i]!, 2);
    mower.unfold = false;
    for (let i = 0; i < 600 && !mower.ready; i++) mower.advance(0.05);
    expect((await reach(mower, wings)).high).toEqual(folded.high);
    expect(new SmallDiscMower().ready).toBe(true);
});
