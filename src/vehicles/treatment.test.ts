import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { vehiclePrice } from "../economy/prices";
import { fitsIn, LargeCarport, LargeSpace, SmallCarport, SmallSpace } from "../structures";
import {
    buildRig, type CareTool, CropCare, isCareTool, LargeSpreader, MediumSpreader, MediumSprayer, ManureSpreader, RowCropTractor, SelfPropelledSprayer, SHOP, SmallSpreader, SmallSprayer, Sprayer, TrackedTractor,
    UtilityTractor, vehicleStats, WaterTanker,
} from ".";
import { compose, multiply, type Pose, type Quat, type Vec3 } from "./rig";
import type { RigNode } from "./vehicle";

const tools = SHOP.map((Model) => new Model()).filter((v) => isCareTool(v) && !(v instanceof ManureSpreader)) as CareTool[];
const load = (tool: CareTool) => loadGltf(new URL(`../../public/${tool.asset}`, import.meta.url));

test("there are three spreaders, two sprayers and three that drive themselves, wider, heavier and dearer from small to large", () => {
    expect(tools.map((t) => [t.care, t.toolWidth])).toEqual([["spreader", 12], ["spreader", 24], ["spreader", 36], ["sprayer", 12], ["sprayer", 24], ["sprayer", 24], ["sprayer", 36], ["sprayer", 48]]);
    // Of sprayers, those in tow and those that drive themselves each by themselves.
    for (const [a, b] of [[0, 1], [1, 2], [3, 4], [5, 6], [6, 7]] as const) {
        expect(tools[b]!.mass).toBeGreaterThan(tools[a]!.mass);
        expect(tools[b]!.tank).toBeGreaterThan(tools[a]!.tank);
        expect(vehiclePrice(tools[b]!).cost).toBeGreaterThan(vehiclePrice(tools[a]!).cost);
    }
    for (const tool of tools) expect(vehicleStats(tool)[1]!.rows[0]).toEqual(["Working width", `${tool.toolWidth} m`]);
});

test("each model has its drawbar, its wheels and what does the work where the class has them, and is as big as it says", async () => {
    for (const tool of tools) {
        const { nodes, meshes, instances } = await load(tool);
        const rig = buildRig({ nodes, primitives: [] });
        const poses: Pose[] = [];
        for (const node of rig.nodes) poses.push(node.parent < 0 ? node : compose(poses[node.parent]!, node));
        const at = (name: string) => poses[rig.nodes.findIndex((node) => node.name === name)]!.translation;
        const wheels = rig.nodes.filter((node) => /^wheel/i.test(node.name));
        if (tool instanceof CropCare) {
            tool.drawbar.forEach((v, i) => expect(at("Hitch")[i]!).toBeCloseTo(v, 3));
            expect(wheels.length).toBe(tool.mounted ? 0 : 2);
            for (const wheel of wheels) expect(wheel.translation[2]).toBeCloseTo(tool.axle, 2);
        } else expect(wheels.length).toBe(4);
        expect(at(tool.care === "spreader" ? "Disc_L" : rig.nodes.some((n) => n.name === "Boom_Frame") ? "Boom_Frame" : "Wing_L")[2]).toBeCloseTo(tool.toolAt, 2);
        const [low, high] = [[9, 9, 9], [-9, -9, -9]];
        for (const { mesh, nodeIndex } of instances) {
            const { vertices } = meshes[mesh]!;
            for (let k = 0; k < vertices.length; k += 8)
                for (let i = 0; i < 3; i++) {
                    const v = poses[nodeIndex]!.translation[i]! + vertices[k + i]!;
                    [low[i], high[i]] = [Math.min(low[i]!, v), Math.max(high[i]!, v)];
                }
        }
        expect(Math.abs(high[0]! - low[0]! - tool.width)).toBeLessThan(0.25);
        expect(Math.abs(high[1]! - tool.height)).toBeLessThan(0.1);
        expect(Math.abs(high[2]! - low[2]! - tool.length)).toBeLessThan(0.4);
        expect(low[1]!).toBeGreaterThan(-0.05);
    }
});

test("the first two sizes go behind any tractor, the bulk spreader needs a larger one for its load", () => {
    const pulls = (tool: CropCare) => [new UtilityTractor(), new RowCropTractor(), new TrackedTractor()].map((t) => t.canTow(tool));
    for (const tool of [new SmallSpreader(), new MediumSpreader(), new SmallSprayer(), new MediumSprayer()]) expect(pulls(tool)).toEqual([true, true, true]);
    expect(pulls(new LargeSpreader())).toEqual([false, true, true]);
});

test("all of them fit a large space, open or covered, and the mounted ones a small one", () => {
    for (const tool of tools) for (const Type of [LargeSpace, LargeCarport]) expect(fitsIn(new Type(), tool)).toBe(true);
    for (const tool of [new SmallSpreader(), new MediumSpreader(), new SmallSprayer()]) for (const Type of [SmallSpace, SmallCarport]) expect(fitsIn(new Type(), tool)).toBe(true);
});

const boomed = SHOP.map((Model) => new Model()).filter((v) => v instanceof WaterTanker || v instanceof SelfPropelledSprayer || v instanceof Sprayer);

test("booms open to about the working width just above the crop, and fold back to the size on the road", async () => {
    expect(boomed).toHaveLength(8);
    for (const tool of boomed) {
        const gltf = await loadGltf(new URL(`../../public/${tool.asset}`, import.meta.url));
        const rig = buildRig({ nodes: gltf.nodes, primitives: [] });
        const moving = tool as unknown as { nodeMotion(node: RigNode): Quat | null; nodeShift(node: RigNode): Vec3 | null };
        /** How far to the side the boom reaches, and how low and high. */
        const size = () => {
            const poses: Pose[] = [];
            for (const node of rig.nodes) {
                const [turn, shift] = [moving.nodeMotion(node), moving.nodeShift(node)];
                const local: Pose = {
                    translation: node.translation.map((v, i) => v + (shift?.[i] ?? 0)) as Vec3,
                    rotation: turn ? multiply(node.rotation, turn) : node.rotation,
                    scale: node.scale,
                };
                poses.push(node.parent < 0 ? local : compose(poses[node.parent]!, local));
            }
            let [side, low, high] = [0, Infinity, 0];
            for (const { mesh, node, nodeIndex } of gltf.instances) {
                if (!/^(Wing|Boom)_[LR]/.test(node)) continue;
                const { vertices } = gltf.meshes[mesh]!;
                for (let k = 0; k < vertices.length; k += 8) {
                    const [x, y] = compose(poses[nodeIndex]!, { translation: [vertices[k]!, vertices[k + 1]!, vertices[k + 2]!], rotation: [0, 0, 0, 1], scale: 1 }).translation;
                    side = Math.max(side, Math.abs(x));
                    [low, high] = [Math.min(low, y), Math.max(high, y)];
                }
            }
            return { width: 2 * side, low, high };
        };
        const open = (unfold: boolean) => {
            tool.unfold = unfold;
            for (let i = 0; i < 600 && !tool.ready; i++) tool.advance(0.05);
            return size();
        };
        const folded = size();
        expect(folded.width).toBeLessThan(tool.width + 0.1);
        expect(folded.high).toBeLessThan(tool.height + 0.01);
        const wide = open(true);
        expect(Math.abs(wide.width / tool.toolWidth - 1)).toBeLessThan(0.06);
        expect(wide.low).toBeGreaterThan(0.35);
        expect(wide.high).toBeLessThan(1.7);
        expect(open(false)).toEqual(folded);
        if (tool instanceof SmallSprayer) continue;
        // Over grown wheat it stays up.
        tool.cropHeight = 1;
        expect(open(true).low).toBeGreaterThan(1);
    }
});
