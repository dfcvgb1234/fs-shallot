import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { vehiclePrice } from "../economy/prices";
import { fitsIn, LargeCarport, LargeSpace, SmallSpace } from "../structures";
import { buildRig, LargeCombine, RowCropTractor, SmallSeedDrill, SHOP, Tillage, TrackedTractor, TwelveFurrowPlough, UtilityTractor, vehicleStats } from ".";

const tools = SHOP.map((Model) => new Model()).filter((v): v is InstanceType<typeof SHOP[number]> & Tillage => v instanceof Tillage);

test("each soil tool's model has its drawbar and its wheels where the class has them, and is as big as it says", async () => {
    expect(tools).toHaveLength(12);
    for (const tool of tools) {
        const { nodes, meshes } = await loadGltf(new URL(`../../public/${tool.asset}`, import.meta.url));
        const rig = buildRig({ nodes, primitives: [] });
        const hitch = rig.nodes.find((node) => node.name === "Hitch")!.translation;
        tool.drawbar.forEach((v, i) => expect(hitch[i]!).toBeCloseTo(v, 3));
        const wheels = rig.nodes.filter((node) => /^wheel/i.test(node.name));
        expect(wheels.length > 0).toBe(!tool.mounted);
        if (wheels.length) expect(wheels.reduce((sum, w) => sum + w.translation[2], 0) / wheels.length).toBeCloseTo(tool.axle, 1);
        expect(meshes.length).toBeGreaterThan(0);
    }
});

test("they get wider, heavier and dearer from small to large, and need larger tractors", () => {
    const tractors = [new UtilityTractor(), new RowCropTractor(), new TrackedTractor()];
    for (let i = 0; i < tools.length; i += 3) {
        const [small, medium, large] = tools.slice(i, i + 3) as [Tillage, Tillage, Tillage];
        expect(new Set([small, medium, large].map((t) => t.category)).size).toBe(1);
        for (const [a, b] of [[small, medium], [medium, large]] as const) {
            expect(b.workingWidth).toBeGreaterThan(a.workingWidth);
            expect(b.mass).toBeGreaterThan(a.mass);
            expect(vehiclePrice(b).cost).toBeGreaterThan(vehiclePrice(a).cost);
        }
        expect(tractors.map((t) => t.canTow(small))).toEqual([true, true, true]);
        expect(tractors[2]!.canTow(large)).toBe(true);
        for (const tool of [small, medium, large]) expect(vehicleStats(tool)[1]!.rows[0]).toEqual(["Working width", `${tool.workingWidth} m`]);
    }
    // Folded it is narrow, but it is still a twelve-meter machine to pull.
    const wide = tools.filter((t) => t.workingWidth === 12);
    expect(wide).toHaveLength(2);
    for (const tool of wide) {
        expect(tool.width).toBeLessThan(4.5);
        expect(tractors.map((t) => t.canTow(tool))).toEqual([false, false, true]);
    }
    for (const tool of tools) expect(new LargeCombine().canTow(tool)).toBe(false);
    expect(new UtilityTractor().canTow(new SmallSeedDrill())).toBe(true);
});

test("all of them fit a large space, open or covered, and the small ones a small space", () => {
    for (const tool of tools) for (const Type of [LargeSpace, LargeCarport]) expect(fitsIn(new Type(), tool)).toBe(true);
    for (let i = 0; i < tools.length; i += 3) expect(fitsIn(new SmallSpace(), tools[i]!)).toBe(true);
});

test("a mounted one turns with the tractor, a trailed one swings in after it", () => {
    const swing = (tool: Tillage) => {
        const tractor = new TrackedTractor().place([0, 0]);
        expect(tractor.couple(tool)).toBe(true);
        tractor.drive([{ x: 0, z: 30 }, { x: 40, z: 40 }]);
        let most = 0;
        for (let i = 0; i < 2000 && tractor.moving; i++) {
            tractor.advance(0.05);
            most = Math.max(most, Math.abs(tractor.shownHeading - tool.heading));
            const pin = tractor.toWorld(tractor.hitch[0], tractor.hitch[2]);
            const eye = tool.toWorld(tool.drawbar[0], tool.drawbar[2]);
            expect(Math.hypot(pin[0] - eye[0], pin[1] - eye[1])).toBeLessThan(1e-6);
        }
        expect(tractor.moving).toBe(false);
        return most;
    };
    for (const tool of tools.filter((t) => t.mounted)) expect(swing(tool)).toBeLessThan(1e-9);
    expect(swing(new TwelveFurrowPlough())).toBeGreaterThan(0.2);
});
