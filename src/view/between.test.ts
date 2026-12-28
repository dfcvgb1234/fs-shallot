import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp, type World } from "@dylanebert/shallot";
import { Clock } from "../economy/clock";
import { DEFAULT_SETTINGS, regenerate, TerrainPlugin } from "../terrain";
import { addVehicle, BaleTrailer, GrainTrailer, type RigNode, RowCropTractor, type Vehicle, VEHICLE_MODELS, VehiclesPlugin } from "../vehicles";
import { IDENTITY } from "../vehicles/rig";
import { DRAWN_BY } from "../vehicles/last-tick";
import { shownVehicle } from "./between";

async function withWorld(run: (world: World) => void) {
    const app = await createApp({ defaults: false, plugins: [TerrainPlugin, VehiclesPlugin] });
    try {
        regenerate(app.world, { ...DEFAULT_SETTINGS, seed: 1234 });
        run(app.world);
    } finally {
        app.dispose();
    }
}

test("a driving machine is drawn a bit further on in every frame", () =>
    withWorld((world) => {
        const tractor = addVehicle(world, new RowCropTractor().place([0, 0]));
        const trailer = addVehicle(world, new GrainTrailer());
        tractor.couple(trailer);
        tractor.drive([{ x: 0, z: 400 }]);
        for (let i = 0; i < 600; i++) world.step(1 / 60);
        const at = () => [tractor, trailer].map((v) => shownVehicle(world, v));
        let was = at();
        let ticks = 0;
        for (let i = 0; i < 60; i++) {
            world.step(1 / 60);
            if (world.resource(Clock).delta > 0) ticks++;
            const now = at();
            for (const k of [0, 1]) {
                expect(now[k]!.position[1] - was[k]!.position[1]).toBeCloseTo(tractor.speed / 60, 2);
                expect(now[k]!.odometer - was[k]!.odometer).toBeCloseTo(tractor.speed / 60, 2);
            }
            // The two still look at each other, not at where the last tick left them.
            expect((now[0] as RowCropTractor).implement).toBe(now[1] as GrainTrailer);
            expect((now[1] as GrainTrailer).tractor).toBe(now[0] as RowCropTractor);
            was = now;
        }
        expect(ticks).toBe(10);
        expect(tractor.speed).toBeGreaterThan(5);
        // Looking changed nothing.
        expect(tractor.implement).toBe(trailer);
    }));

test("the short way round, and at once for one that is put somewhere", () =>
    withWorld((world) => {
        const tractor = addVehicle(world, new RowCropTractor().place([0, 0]));
        const clock = world.resource(Clock);
        const half = () => {
            // To the tick, and half of the way to the next.
            clock.rest = 0.1 - 1 / 60;
            world.step(1 / 60);
            clock.rest = 0.05;
        };
        half();
        expect(shownVehicle(world, tractor).position).toEqual([0, 0]);
        tractor.heading = tractor.shownHeading = Math.PI - 0.05;
        // Turned over the back by a job in the tick.
        tractor.advance = () => ((tractor.heading = tractor.shownHeading = -Math.PI + 0.05), 0);
        half();
        expect(Math.abs(shownVehicle(world, tractor).shownHeading)).toBeCloseTo(Math.PI, 5);
        tractor.advance = () => 0;
        half();
        tractor.place([200, 0]);
        expect(shownVehicle(world, tractor)).toBe(tractor);
        tractor.advance = () => (tractor.place([-200, 0]), 0);
        half();
        expect(shownVehicle(world, tractor)).toBe(tractor);
    }));

/** The names of a model's nodes, out of its file. */
function nodesOf(asset: string): RigNode[] {
    const file = readFileSync(join(import.meta.dir, "../../public", asset));
    const { nodes } = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as { nodes: { name?: string }[] };
    return nodes.map(({ name }) => ({ name: name ?? "", parent: -1, translation: [0, 0, 0], rotation: IDENTITY, scale: 1, radius: 0.5 }));
}

test("every number that a moving part is drawn by is smoothed", () => {
    const missing = new Set<string>();
    let parts = 0;
    for (const Model of VEHICLE_MODELS) {
        const vehicle = new Model();
        const read = new Set<string>();
        const watched = new Proxy(vehicle, {
            get(target, name, receiver) {
                if (typeof name === "string" && Object.hasOwn(target, name) && typeof Reflect.get(target, name) === "number") read.add(name);
                return Reflect.get(target, name, receiver) as unknown;
            },
        }) as Vehicle;
        if (!vehicle.asset) continue;
        for (const node of nodesOf(vehicle.asset)) if (watched.nodeMotion(node) ?? watched.nodeShift(node)) parts++;
        if (watched instanceof BaleTrailer) watched.balePoses();
        const writes = changing(vehicle);
        for (const name of read) if (writes.has(name) && !(DRAWN_BY as readonly string[]).includes(name)) missing.add(`${vehicle.model}: ${name}`);
    }
    expect([...missing]).toEqual([]);
    expect(parts).toBeGreaterThan(100);
});

/** The numbers a machine sets while it drives and works. */
function changing(vehicle: Vehicle): Set<string> {
    const writes = new Set<string>();
    const watched = new Proxy(vehicle, {
        set(target, name, value, receiver) {
            if (typeof name === "string") writes.add(name);
            return Reflect.set(target, name, value, receiver);
        },
    }) as Vehicle;
    watched.drive([{ x: 0, z: 50 }]);
    watched.advance(1);
    return writes;
}
