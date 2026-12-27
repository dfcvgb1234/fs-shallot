import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { HeaderSpace } from "../structures";
import { angleDelta, type Vec3 } from "./rig";
import { buildRig, CombineHarvester, DraperHeader, GrainHeader, GrainTrailer, Harvester, LargeCombine, MediumCombine, RowCropTractor, SmallSeedDrill, TrackedTractor, UtilityTractor, type Vehicle } from ".";

const load = async (vehicle: Vehicle) => buildRig({ nodes: (await loadGltf(new URL(`../../public/${vehicle.asset}`, import.meta.url))).nodes, primitives: [] });
const close = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 2));

test("the larger combines' models have a feeder with its hook, and an auger with its spout, where the classes have them", async () => {
    for (const combine of [new MediumCombine(), new LargeCombine()]) {
        const { nodes } = await load(combine);
        const named = (name: string) => nodes.find((node) => node.name === name)!;
        const [feeder, hook, auger, spout] = [named("Feeder"), named("Coupling"), named("Unloading_Auger"), named("Spout")];
        close(feeder.translation, combine.feederHinge);
        close(hook.translation.map((v, i) => v + feeder.translation[i]!) as Vec3, combine.hitch);
        // Folded it points back; swung out, that way is to the left.
        const [, y, z] = spout.translation;
        close([auger.translation[0] - z, auger.translation[1] + y, auger.translation[2]], combine.spout);
        const wheels = nodes.filter((node) => /^wheel/i.test(node.name));
        expect(wheels.length).toBeGreaterThanOrEqual(4);
        for (const wheel of wheels) expect(wheel.radius).toBeGreaterThan(0.3);
    }
});

test("the headers' models have a reel, an auger and the frame that goes on the feeder", async () => {
    for (const header of [new GrainHeader(), new DraperHeader()]) {
        const { nodes } = await load(header);
        for (const name of [header.reelNode, header.augerNode]) expect(nodes.some((node) => node.name === name)).toBe(true);
        close(nodes.find((node) => node.name === "Hitch")!.translation, header.drawbar);
    }
});

test("the larger tractors' drawbar pins are where their models have them, and the tracked one bends in the middle", async () => {
    for (const tractor of [new RowCropTractor(), new TrackedTractor()]) close((await load(tractor)).nodes.find((node) => node.name === "Hitch")!.translation, tractor.hitch);
    const { nodes } = await load(new TrackedTractor());
    const front = nodes.findIndex((node) => node.name === "Frame_Front");
    expect(nodes[front]!.translation[2]).toBeLessThan(0);
    expect(nodes.filter((node) => node.parent === front && /^Wheel_F/.test(node.name)).length).toBe(6);
    expect(nodes.filter((node) => node.parent !== front && /^Wheel_B/.test(node.name)).length).toBe(6);
    // Its wheels roll but do not steer: the frame does.
    expect(nodes.some((node) => /^wheel.*(front|rear)/i.test(node.name))).toBe(false);
});

test("a combine takes headers up to its width, a tractor none, and a combine nothing else", () => {
    const [small, medium, large] = [new CombineHarvester(), new MediumCombine(), new LargeCombine()];
    const [grain, draper] = [new GrainHeader(), new DraperHeader()];
    expect([small, medium, large].map((c) => c.canTow(grain))).toEqual([false, true, true]);
    expect([small, medium, large].map((c) => c.canTow(draper))).toEqual([false, false, true]);
    for (const tractor of [new UtilityTractor(), new TrackedTractor()]) expect(tractor.canTow(grain)).toBe(false);
    for (const other of [new GrainTrailer(), new SmallSeedDrill()]) expect(large.canTow(other)).toBe(false);
    for (const tractor of [new RowCropTractor(), new TrackedTractor()]) for (const other of [new GrainTrailer(), new SmallSeedDrill()]) expect(tractor.canTow(other)).toBe(true);
});

test("a combine cuts as wide as the header it has on, up to its knife", () => {
    const combine = new LargeCombine().place([0, 0]);
    expect(combine.cutWidth).toBe(0);
    const header = new DraperHeader();
    expect(combine.couple(header)).toBe(true);
    expect(combine.cutWidth).toBe(12.2);
    expect(combine.reach / 2).toBeCloseTo(header.position[1] + header.length / 2, 6);
    expect(combine.towed).toBe(0);
    combine.uncouple();
    expect(combine.cutWidth).toBe(0);
    expect(new CombineHarvester().cutWidth).toBe(5);
});

test("a header stays on the feeder, up on the way and down to cut, and turns only while cutting", () => {
    const combine = new MediumCombine().place([0, 0]);
    const header = new GrainHeader();
    combine.couple(header);
    const level = combine.headerPose(header);
    close(level.translation, [0, 0, combine.hitch[2] - header.drawbar[2]]);
    combine.drive([{ x: 0, z: 40 }, { x: 30, z: 60 }, { x: 90, z: 60, working: true }]);
    let [highest, turned] = [0, 0];
    const angle = () => (header as unknown as { reelAngle: number }).reelAngle;
    while (combine.moving) {
        const before = angle();
        combine.advance(1 / 60);
        const [hx, hz] = combine.toWorld(0, combine.hitch[2] - header.drawbar[2]);
        expect(Math.hypot(header.position[0] - hx, header.position[1] - hz)).toBeLessThan(1e-6);
        expect(Math.abs(angleDelta(header.heading, combine.shownHeading))).toBeLessThan(1e-9);
        if (combine.lift === 1) highest = Math.max(highest, combine.headerPose(header).translation[1]);
        if (combine.working && combine.lift === 0) turned += angle() - before;
    }
    expect(highest).toBeGreaterThan(0.4);
    expect(turned).toBeGreaterThan(5);
    combine.advance(2);
    expect(combine.settled).toBe(true);
    close(combine.headerPose(header).translation, level.translation);
});

test("a combine drives front first up to a header in its space, and backs out clear of it", () => {
    for (const [combine, header] of [
        [new MediumCombine(), new GrainHeader()],
        [new LargeCombine(), new DraperHeader()],
    ] as [Harvester, GrainHeader][]) {
        const space = new HeaderSpace();
        space.position = [30, -10];
        space.heading = 0.8;
        const { at, heading } = space.bayPose(0);
        header.place(at, heading + Math.PI);
        const stand = -combine.reachTo(header);
        const front = stand + header.length / 2;
        combine.place([at[0] + 70, at[1] - 30]);
        combine.drive(space.driveInto(0, stand, front));
        while (!combine.settled) combine.advance(0.05);
        // On coupling the header doesn't jump.
        combine.couple(header);
        expect(Math.hypot(header.position[0] - at[0], header.position[1] - at[1])).toBeLessThan(0.1);
        expect(Math.abs(angleDelta(header.heading, heading + Math.PI))).toBeLessThan(0.02);
        combine.drive(space.backOut(0, front));
        while (combine.moving) {
            combine.advance(0.05);
            // Straight until it is out, so it takes nothing beside it along.
            for (const x of [-0.5, 0.5])
                for (const z of [-0.5, 0.5]) {
                    const [side, along] = space.toLocal(...header.toWorld(x * header.width, z * header.length));
                    if (along < space.depth / 2 + 0.5) expect(Math.abs(side)).toBeLessThan(space.width / 2);
                }
        }
        // It stands across the front, ready to drive off.
        expect(Math.abs(angleDelta(combine.heading, heading))).toBeLessThan(Math.PI / 2 + 0.3);
    }
});
