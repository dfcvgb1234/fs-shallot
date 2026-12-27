import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { vehiclePrice } from "../economy/prices";
import { fitsIn, LargeCarport, LargeSpace, SmallSpace } from "../structures";
import { buildRig, Drill, LargeSeedDrill, MediumSeedDrill, RowCropTractor, SHOP, SmallSeedDrill, TrackedTractor, UtilityTractor } from ".";

const drills = [new SmallSeedDrill(), new MediumSeedDrill(), new LargeSeedDrill()];

test("the shop has three seed drills, each wider and dearer, for a larger tractor", () => {
    expect(SHOP.filter((Model) => new Model() instanceof Drill).map((Model) => new Model().model)).toEqual(drills.map((d) => d.model));
    const tractors = [new UtilityTractor(), new RowCropTractor(), new TrackedTractor()];
    for (const [i, drill] of drills.entries()) {
        expect(tractors.map((t) => t.canTow(drill))).toEqual([0, 1, 2].map((size) => size >= i));
        if (!i) continue;
        expect(drill.sowingWidth).toBeGreaterThan(drills[i - 1]!.sowingWidth);
        expect(vehiclePrice(drill).cost).toBeGreaterThan(vehiclePrice(drills[i - 1]!).cost);
    }
    for (const drill of drills) for (const Type of [LargeSpace, LargeCarport]) expect(fitsIn(new Type(), drill)).toBe(true);
    expect(fitsIn(new SmallSpace(), drills[0]!)).toBe(true);
});

test("each one's model has its drawbar, its wheels and its wings where the class has them", async () => {
    for (const drill of drills) {
        const { nodes } = await loadGltf(new URL(`../../public/${drill.asset}`, import.meta.url));
        const rig = buildRig({ nodes, primitives: [] });
        const hitch = rig.nodes.find((node) => node.name === "Hitch")!.translation;
        drill.drawbar.forEach((v, i) => expect(hitch[i]!).toBeCloseTo(v, 3));
        const wheels = rig.nodes.filter((node) => /^wheel/i.test(node.name));
        expect(wheels.length).toBe(drill.mounted ? 0 : 2);
        for (const wheel of wheels) expect(wheel.translation[2]).toBeCloseTo(drill.axle, 3);
        expect(rig.nodes.some((node) => node.name === "Wing_L")).toBe(drill.folds);
    }
});
