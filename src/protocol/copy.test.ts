import { createApp } from "@dylanebert/shallot";
import { expect, test } from "bun:test";
import { buildFarms } from "../bench/farms";
import { Clock } from "../economy/clock";
import { deleteField, Fields } from "../fields";
import { Intake } from "../planning/intake";
import { Copier } from "../sim/copy";
import { createSim } from "../sim/testing";
import { STRUCTURE_TYPES, Structures } from "../structures";
import { DRAWN_BY } from "../vehicles/last-tick";
import { shownVehicle } from "../view/between";
import { moveEarth, previewTerrain, regenerate, RESOLUTION, Terrain } from "../terrain";
import { removeVehicle, type Vehicle, VEHICLE_MODELS, Vehicles } from "../vehicles";
import { differences } from "../../tests/differences";
import { Copy } from "./copy";

test("there is a copy of every kind of machine and building", async () => {
    const [rules, page] = await Promise.all([0, 1].map(() => createApp({ defaults: false, plugins: [] })));
    try {
        rules!.world.resource(Vehicles).list.push(...VEHICLE_MODELS.map((Model, i) => Object.assign(new Model(), { id: i + 1 })));
        rules!.world.resource(Structures).list.push(...STRUCTURE_TYPES.map((Type, i) => Object.assign(new Type(), { id: i + 1 })));
        new Copy(page!.world).apply(structuredClone(new Copier(rules!.world).look()));
        expect(differences(rules!.world, page!.world)).toEqual([]);
    } finally {
        for (const app of [rules, page]) app!.dispose();
    }
});

test("the page's copy is what the rules have, through work, building, digging and another map", async () => {
    const sim = await createSim({ countryside: true });
    const page = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = sim;
        buildFarms(world, 40);
        const [copier, copy] = [new Copier(world), new Copy(page.world)];
        /** Let some seconds pass, and bring the copy up to date as another thread would. */
        const pass = (seconds: number) => {
            world.resource(Clock).skip = seconds;
            world.step(1 / 60);
            const changes = copier.look();
            copy.apply(structuredClone(changes));
            return changes;
        };
        pass(0.1);
        expect(differences(world, page.world)).toEqual([]);

        for (let i = 0; i < 60; i++) pass(20);
        expect(world.resource(Vehicles).list.filter((v) => v.task).length).toBeGreaterThan(5);
        expect(differences(world, page.world)).toEqual([]);
        // On their way between two ticks they are drawn at the same place, with their parts the same way.
        const drawn = (of: typeof world) => of.resource(Vehicles).list.map((v) => shownVehicle(of, v)).map((v) => [...v.position, v.heading, ...DRAWN_BY.map((name) => (v as unknown as Record<string, unknown>)[name])]);
        world.step(0.15);
        pass(0);
        expect(world.resource(Clock).rest).toBeGreaterThan(0);
        const places = world.resource(Vehicles).list.map((v) => [...v.position]);
        expect(drawn(world).filter(([x, z], i) => x !== places[i]![0] || z !== places[i]![1]).length).toBeGreaterThan(2);
        expect(drawn(page.world)).toEqual(drawn(world));
        // A moment changes little, however much there is.
        expect(pass(0.1).put.length).toBeLessThan(world.resource(Vehicles).list.length * 15);
        expect(pass(0).made).toEqual([]);

        // What is made comes over, and what goes is let go of.
        const { list } = page.world.resource(Vehicles);
        const gone = world.resource(Vehicles).list.find((v) => !v.task)!;
        const copied = list.find((v) => v.id === gone.id)!;
        expect(copied).toBeInstanceOf(gone.constructor as new () => Vehicle);
        removeVehicle(world, gone);
        deleteField(world, world.resource(Fields).list[0]!.id);
        sim.farm({ buildings: ["silo"], workers: 1, near: [600, 600] });
        world.resource(Intake).structures.push(world.resource(Structures).list[0]!);
        pass(1);
        expect(page.world.resource(Vehicles).list).not.toContain(copied);
        expect(page.world.resource(Intake).structures[0]).toBe(page.world.resource(Structures).list[0]);
        expect(differences(world, page.world)).toEqual([]);

        // A little digging sends a little ground.
        const middle = (RESOLUTION * RESOLUTION - 1) / 2;
        moveEarth(world, { index: Uint32Array.of(middle, middle + 2), change: Float32Array.of(1, 2) }, 1);
        expect(pass(0).ground!.map.heights).toHaveLength(3);
        expect(page.world.resource(Terrain).touched).not.toBeNull();
        previewTerrain(world, new Float32Array(RESOLUTION * RESOLUTION).fill(0.5));
        pass(0);
        moveEarth(world, { index: Uint32Array.of(middle), change: Float32Array.of(1) }, 1);
        pass(0);
        expect(differences(world, page.world)).toEqual([]);
        previewTerrain(world, null);

        regenerate(world, { seed: 99, size: 2048 });
        pass(0.1);
        pass(0.1);
        expect(differences(world, page.world)).toEqual([]);
        expect(page.world.resource(Terrain).map!.settings).toEqual(world.resource(Terrain).map!.settings);
    } finally {
        sim.dispose();
        page.dispose();
    }
}, 60_000);
