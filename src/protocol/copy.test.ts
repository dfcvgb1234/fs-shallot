import { createApp, type World } from "@dylanebert/shallot";
import { expect, test } from "bun:test";
import { buildFarms } from "../bench/farms";
import { Clock } from "../economy/clock";
import { deleteField, Fields } from "../fields";
import { Intake } from "../planning/intake";
import { COPIED, rootsOf } from "../sim/copied";
import { Copier, GRIDS } from "../sim/copy";
import { createSim } from "../sim/testing";
import { Structures } from "../structures";
import { Ground, moveEarth, previewTerrain, regenerate, RESOLUTION, Terrain } from "../terrain";
import { removeVehicle, type Vehicle, Vehicles } from "../vehicles";
import { Copy } from "./copy";

/** Where a copy differs from what it is of, but for functions: the rules' own are nothing to the page. */
function differences(world: World, page: World): string[] {
    const out: string[] = [];
    const seen = new Map<object, object>();
    const compare = (a: unknown, b: unknown, at: string): void => {
        if (Object.is(a, b) || typeof a === "function" || out.length > 10) return;
        if (typeof a !== "object" || typeof b !== "object" || !a || !b || a.constructor !== b.constructor) return void out.push(`${at}: ${a} is ${b}`);
        // One thing that hangs from two others does so in the copy as well; lists of numbers may be there twice.
        if (seen.has(a) && !Array.isArray(a)) return seen.get(a) === b ? undefined : void out.push(`${at} is another`);
        seen.set(a, b);
        if (a instanceof Set) return void ([...a].join() !== [...(b as typeof a)].join() && out.push(`${at}: another set`));
        const own = (key: unknown) => typeof (a as Record<string, unknown>)[key as string] !== "function";
        const [ofA, ofB] = [a, b].map((o) => (o instanceof Map ? [...o] : Object.entries(o).filter(([key]) => own(key))));
        if (ofA!.length !== ofB!.length) out.push(`${at}: ${ofA!.length} are ${ofB!.length}`);
        const there = new Map(ofB as [unknown, unknown][]);
        for (const [key, value] of ofA as [unknown, unknown][]) compare(value, there.get(key), `${at}.${key}`);
    };
    const copies = rootsOf(page);
    for (const [i, root] of rootsOf(world).entries()) for (const key of COPIED[i]!.keys) compare(root[key], copies[i]![key], `${i}.${key}`);
    for (const name of ["map", "shown"] as const) {
        const [a, b] = [world, page].map((w) => w.resource(Terrain)[name]);
        if (!a || !b) {
            if (a !== b) out.push(`${name} is missing`);
            continue;
        }
        if (Buffer.compare(new Uint8Array(a.heights.buffer), new Uint8Array(b.heights.buffer))) out.push(`${name} has other heights`);
        if (Buffer.compare(new Uint8Array(a.waterDistance.buffer), new Uint8Array(b.waterDistance.buffer))) out.push(`${name} has other water`);
        if (a.min !== b.min || a.max !== b.max || a.settings.size !== b.settings.size) out.push(`${name} has another range`);
    }
    for (const name of GRIDS) {
        const [a, b] = [world, page].map((w) => w.resource(Ground)[name]);
        if (a!.size !== b!.size || a!.pages.size !== b!.pages.size) out.push(`${name}: ${a!.pages.size} pages are ${b!.pages.size}`);
        for (const { px, pz, data } of a!.pages.values()) if (Buffer.compare(new Uint8Array(data.buffer), new Uint8Array(b!.pageAt(px, pz)?.data.buffer ?? new ArrayBuffer(0)))) out.push(`${name}: another page ${px} ${pz}`);
    }
    if (Buffer.compare(world.resource(Ground).looks.data, page.resource(Ground).looks.data)) out.push("fields look different");
    return out;
}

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
    } finally {
        sim.dispose();
        page.dispose();
    }
}, 60_000);
