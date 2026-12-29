import { expect, test } from "bun:test";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { angleDelta, type Vec3 } from "./rig";
import { buildRig, CombineHarvester, DraperHeader, GrainHeader, GrainTrailer, Harvester, type Header, LargeCombine, MediumCombine, RowCropTractor, SmallSeedDrill, TrackedTractor, UtilityTractor, type Vehicle } from ".";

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
    // It has gone from its wagon onto the feeder on the way.
    header.advance(3);
    expect(combine.settled).toBe(true);
    close(combine.headerPose(header).translation, level.translation);
});

test("on its wagon a header follows the combine lengthwise, through any bend", () => {
    for (const [combine, header] of [
        [new MediumCombine(), new GrainHeader()],
        [new LargeCombine(), new DraperHeader()],
    ] as [Harvester, Header][]) {
        combine.place([0, 0]);
        header.place([0, combine.pin[2] - header.wagon.drawbar[2]]);
        expect(combine.canTow(header.wagon)).toBe(true);
        expect(combine.couple(header.wagon)).toBe(true);
        expect(combine.header).toBeNull();
        expect(combine.cutWidth).toBe(0);
        // All of it is behind the combine, as long as the header is wide.
        expect(combine.towed).toBeGreaterThan(header.width);
        combine.drive([{ x: 0, z: 40 }, { x: 60, z: 70 }, { x: 60, z: 10 }, { x: 0, z: -40 }]);
        while (combine.moving) {
            combine.advance(1 / 20);
            const [px, pz] = combine.toWorld(0, combine.pin[2]);
            const [ex, ez] = header.wagon.toWorld(0, header.wagon.drawbar[2]);
            expect(Math.hypot(ex - px, ez - pz)).toBeLessThan(1e-6);
            expect(Math.hypot(header.position[0] - header.wagon.position[0], header.position[1] - header.wagon.position[1])).toBeLessThan(1);
            expect(Math.abs(angleDelta(header.heading, header.wagon.heading + Math.PI / 2))).toBeLessThan(1e-9);
        }
    }
});
