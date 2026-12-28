import { createApp, type World } from "@dylanebert/shallot";
import { loadGltf } from "@dylanebert/shallot/gltf";
import { expect, test } from "bun:test";
import { createArea } from "../areas";
import { addBarrier } from "../barriers";
import { createField } from "../fields";
import { addRoad } from "../roads";
import { Silo, Structures } from "../structures";
import { DEFAULT_SETTINGS, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { VegetationView } from "../vegetation/view";
import type { Animal } from "../vehicles/cargo";
import { buildRig, type RigNode } from "../vehicles/vehicle";
import { setWeather } from "../weather";
import { BARNS, CattleBarn, ManureStore, Pigsty, SheepBarn } from "./buildings";
import { freeOutside, Outside, outsideNow, placesOutside } from "./outside";
import { SPOTS, type Stand, standAt, standsAt } from "./spots";

/** Half the width of each animal, and how far it reaches back and forward from where it stands. */
const SIZES: Record<Animal, [half: number, back: number, front: number]> = { cattle: [0.4, 1.17, 1.54], sheep: [0.3, 0.7, 0.82], pigs: [0.25, 0.85, 1] };

const corners = (animal: Animal, { x, z, heading }: Stand) => {
    const [half, back, front] = SIZES[animal];
    const [s, c] = [Math.sin(heading), Math.cos(heading)];
    return ([[-half, -back], [half, -back], [half, front], [-half, front]] as const).map(([a, b]) => [x + a * c + b * s, z - a * s + b * c] as const);
};

/** How deep two outlines are in each other, in meters: 0 or less when they are apart. */
function overlap(a: (readonly [number, number])[], b: (readonly [number, number])[]): number {
    let least = Infinity;
    for (const shape of [a, b])
        for (let i = 0; i < 2; i++) {
            const [dx, dz] = [shape[i + 1]![0] - shape[i]![0], shape[i + 1]![1] - shape[i]![1]];
            const l = Math.hypot(dx, dz);
            const span = (points: typeof a) => points.map(([x, z]) => (x * dx + z * dz) / l);
            const [p, q] = [span(a), span(b)];
            least = Math.min(least, Math.max(...p) - Math.min(...q), Math.max(...q) - Math.min(...p));
        }
    return least;
}

test("animals stand and walk in their barn and out of each other", () => {
    for (const Barn of BARNS) {
        const { animal, width, depth, type } = new Barn();
        const all = SPOTS[animal].length;
        expect(all).toBeLessThanOrEqual(type.places);
        expect(standsAt(animal, 3, 0)).toHaveLength(3);
        for (let time = 0; time < 200; time += 1.3) {
            const outlines = standsAt(animal, all, time).map((stand) => corners(animal, stand));
            for (const [x, z] of outlines.flat()) {
                expect(Math.abs(x)).toBeLessThan(width / 2);
                expect(Math.abs(z)).toBeLessThan(depth / 2);
            }
            for (const [i, a] of outlines.entries()) for (const b of outlines.slice(i + 1)) expect(overlap(a, b)).toBeLessThan(0.12);
        }
    }
});

test("those that walk go there and back, without a jump", () => {
    for (const animal of Object.keys(SPOTS) as Animal[]) {
        const walked = new Set<number>();
        let before = standsAt(animal, 99, 0);
        for (let time = 0.1; time < 150; time += 0.1) {
            const now = standsAt(animal, 99, time);
            for (const [i, { x, heading }] of now.entries()) {
                expect(Math.abs(x - before[i]!.x)).toBeLessThan(0.04);
                expect(Math.abs(Math.sin((heading - before[i]!.heading) / 2))).toBeLessThan(0.12);
                if (x !== before[i]!.x) walked.add(i);
            }
            before = now;
        }
        expect(walked.size).toBe(SPOTS[animal].filter(({ walk }) => walk !== undefined).length);
    }
});

test("each animal's model is as big as its places are made for, with its feet on the ground", async () => {
    for (const [animal, file] of [["cattle", "cow"], ["sheep", "sheep"], ["pigs", "pig"]] as const) {
        const { meshes } = await loadGltf(new URL(`../../public/models/${file}.glb`, import.meta.url));
        const points = meshes.flatMap(({ vertices }) => Array.from({ length: vertices.length / 8 }, (_, i) => [...vertices.subarray(i * 8, i * 8 + 3)]));
        const [half, back, front] = SIZES[animal];
        const of = (axis: number) => points.map((p) => p[axis]!);
        expect(Math.min(...of(1))).toBeCloseTo(0, 1);
        expect(Math.max(...of(0))).toBeLessThan(half + 0.06);
        expect(-Math.min(...of(2))).toBeLessThan(back + 0.06);
        expect(Math.max(...of(2))).toBeLessThan(front + 0.06);
    }
});

test("the heap in a manure store is as high as it is full", async () => {
    const { nodes } = await loadGltf(new URL("../../public/models/manure-store.glb", import.meta.url));
    const heap = buildRig({ nodes, primitives: [] }).nodes.find(({ name }) => name === "Heap")!;
    const store = new ManureStore();
    const { look } = store;
    const high = () => (store as unknown as { nodeScale(node: RigNode): [number, number, number] }).nodeScale(heap)[1];
    expect(high()).toBeCloseTo(0, 2);
    store.putIn("manure", store.capacityOf("manure") / 2);
    const half = high();
    store.putIn("manure", store.capacityOf("manure") / 2);
    expect(high()).toBeCloseTo(2 * half, 6);
    // It is drawn anew when it has changed enough.
    expect(store.look).not.toBe(look);
});

/** A cattle barn alone on level grass, facing +z. */
async function onGrass(check: (world: World, barn: CattleBarn, heights: Float32Array) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const heights = new Float32Array(RESOLUTION * RESOLUTION).fill(5);
        world.resource(Terrain).map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights, waterDistance: new Float32Array(RESOLUTION * RESOLUTION).fill(500), min: 5, max: 5 } as unknown as Heightmap;
        const barn = Object.assign(new CattleBarn(), { id: 1, position: [0, 0], heading: 0, construction: null });
        world.resource(Structures).list.push(barn);
        check(world, barn, heights);
    } finally {
        app.dispose();
    }
}

test("outside they keep within 10 m of the barn, clear of its walls, its yard and each other", () => {
    for (const Barn of [CattleBarn, SheepBarn]) {
        const barn = new Barn();
        const { animal, width, depth } = barn;
        const places = placesOutside(barn);
        expect(places).toHaveLength(8);
        for (let time = 0; time < 200; time += 0.7) {
            const outlines = places.map((spot, i) => corners(animal, standAt(spot, i, time)));
            for (const outline of outlines) {
                for (const [x, z] of outline) {
                    const [dx, dz] = [Math.abs(x) - width / 2, Math.abs(z) - depth / 2];
                    expect(Math.max(dx, dz)).toBeGreaterThan(0.2);
                    expect(Math.hypot(Math.max(0, dx), Math.max(0, dz))).toBeLessThan(11);
                    expect(z).toBeLessThan(depth / 2);
                }
            }
            for (const [i, a] of outlines.entries()) for (const b of outlines.slice(i + 1)) expect(overlap(a, b)).toBeLessThan(0);
        }
    }
    expect(placesOutside(new Pigsty())).toEqual([]);
});

test("they face the way they walk, there and back", () => {
    for (const [i, spot] of [CattleBarn, SheepBarn].flatMap((Barn) => placesOutside(new Barn())).entries()) {
        let steps = 0;
        for (let time = 0; time < 120; time += 0.1) {
            const [a, b] = [standAt(spot, i, time), standAt(spot, i, time + 0.1)];
            if (Math.hypot(b.x - a.x, b.z - a.z) < 0.034) continue;
            steps++;
            expect((b.x - a.x) * Math.sin(a.heading) + (b.z - a.z) * Math.cos(a.heading)).toBeGreaterThan(0.033);
        }
        expect(steps > 0).toBe(spot.walk !== undefined);
    }
});

test("on open grass all places outside are free, and what is built takes those it is on", () =>
    onGrass((world, barn) => {
        const all = placesOutside(barn);
        const free = () => freeOutside(world, barn);
        expect(free()).toEqual(all);
        // Its left side is x > 14, its back z < -6.5.
        const left = all.filter(({ x }) => x > 14).length;
        const back = all.filter(({ x }) => Math.abs(x) < 14).length;
        createArea(world, "grass", [[-60, -60], [60, -60], [60, 60], [-60, 60]]);
        expect(free()).toEqual(all);
        const silo = Object.assign(new Silo(), { id: 2, position: [21, -6], heading: 0, construction: 0.5 });
        world.resource(Structures).list.push(silo);
        expect(free().length).toBeLessThan(all.length);
        expect(free().every(({ x }) => x < 21 - silo.width / 2)).toBe(true);
        // Seen from behind, the yard of a silo there reaches as far as the barn.
        Object.assign(silo, { position: [0, -36], heading: 0 });
        expect(free().length).toBeLessThan(all.length);
        world.resource(Structures).list.pop();
        const field = createField(world, [[-40, -40], [40, -40], [40, -9], [-40, -9]]);
        expect(free().every(({ x }) => Math.abs(x) > 14)).toBe(true);
        expect(free().length).toBeLessThanOrEqual(all.length - back);
        field.points = field.points.map(([x, z]) => [x + 300, z]);
        addRoad(world, "asphalt-path", [[17, -100], [17, 100]], new Set());
        expect(free()).toHaveLength(all.length - left);
    }));

test("gravel, fences and trees keep them away too", () =>
    onGrass((world, barn) => {
        const all = placesOutside(barn).length;
        const free = () => freeOutside(world, barn).length;
        const { plants } = world.resource(VegetationView);
        const [first] = placesOutside(barn);
        plants.set(1, { x: first!.x + 0.5, z: first!.z } as never);
        expect(free()).toBe(all - 1);
        plants.clear();
        addBarrier(world, { id: 1, type: "hedge", points: [[-16, -5], [-16, 30]], gates: [] });
        expect(free()).toBe(all - 1);
        createArea(world, "gravel", [[-60, -60], [60, -60], [60, 60], [-60, 60]]);
        expect(free()).toBe(0);
    }));

test("wet and steep ground is no place for them", () =>
    onGrass((world, barn, heights) => {
        heights.fill(0.1);
        expect(freeOutside(world, barn)).toEqual([]);
        for (let i = 0; i < heights.length; i++) heights[i] = 200 + (i % RESOLUTION) * (1024 / (RESOLUTION - 1)) * 0.3;
        expect(freeOutside(world, barn)).toEqual([]);
        for (let i = 0; i < heights.length; i++) heights[i] = 200 + (i % RESOLUTION) * (1024 / (RESOLUTION - 1)) * 0.1;
        expect(freeOutside(world, barn)).toEqual(placesOutside(barn));
    }));

test("they go in for bad weather, and when their place is built on", () =>
    onGrass((world, barn) => {
        const out = () => outsideNow(world, barn).length;
        expect(out()).toBe(8);
        for (const kind of ["rain", "storm", "snow", "frost"] as const) {
            setWeather(world, kind);
            expect(out()).toBe(0);
        }
        setWeather(world, "cloudy");
        expect(out()).toBe(8);
        createArea(world, "asphalt", [[-60, -60], [60, -60], [60, 60], [-60, 60]]);
        expect(out()).toBe(0);
        expect(world.resource(Outside).free.size).toBe(1);
    }));
