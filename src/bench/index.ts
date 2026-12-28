import { DiagnosticsStore, type Plugin, type World } from "@dylanebert/shallot";
import { print } from "../console";
import { DepthOfField } from "../depth-of-field";
import { Clock, MONTH, shownTime } from "../economy/clock";
import { center, Fields, pointInPolygon } from "../fields";
import { Crops } from "../fields/crops";
import type { Point2 } from "../fields/geometry";
import { Picture, type Shadows } from "../picture";
import { RtsCamera, snapPose } from "../rts-camera";
import { SimPlugin } from "../sim";
import { heightAt, Terrain } from "../terrain";
import { setVegetation, Vegetation } from "../vegetation";
import { densestForest, VegetationView } from "../vegetation/view";
import { Vehicles } from "../vehicles";
import { setWeather, Weather } from "../weather";
import { bareMap, buildFarms, STRESS_LAND } from "./farms";

/**
 * Measures how fast the game draws, on the player's own machine: `bench` in the console goes through a set of views,
 * with parts of the picture switched off in turn, and prints a table to copy.
 */

export const Bench = {
    create: () => ({
        /** what is being measured; each frame takes it one step on */
        running: null as Generator<void> | null,
        /** machines of the farm that is to be built once there is a map, or 0 */
        farm: 0,
        /** frames that pass before counting, for a view to settle in, and frames that are counted */
        settle: 40,
        count: 120,
    }),
};

interface View {
    name: string;
    at: Point2;
    distance: number;
    without?: "blur" | "grass" | "crops" | "shadows" | "blur, grass and shadows";
    shadows?: Shadows;
    rain?: boolean;
}

/** Open ground with neither fields nor many trees near the middle of the map. */
function meadow(world: World): Point2 {
    const { map } = world.resource(Terrain);
    const fields = world.resource(Fields).list;
    const plants = [...world.resource(VegetationView).plants.values()];
    let best: { at: Point2; trees: number } | null = null;
    for (let i = 1; i < 400; i++) {
        const [a, r] = [i * 2.4, 40 * Math.sqrt(i)];
        const at: Point2 = [Math.sin(a) * r, Math.cos(a) * r];
        if (!map || heightAt(map, ...at) < 2 || fields.some((f) => Math.hypot(at[0] - center(f.points)[0], at[1] - center(f.points)[1]) < 150 || pointInPolygon(...at, f.points))) continue;
        const trees = plants.filter((p) => Math.hypot(p.x - at[0], p.z - at[1]) < 60).length;
        if (!best || trees < best.trees) best = { at, trees };
        if (!trees) break;
    }
    return best?.at ?? [0, 0];
}

function views(world: World): View[] {
    const { focusX, focusZ } = world.resource(RtsCamera);
    const near = (p: Point2) => Math.hypot(p[0] - focusX, p[1] - focusZ);
    const middles = world.resource(Fields).list.filter((f) => f.crop && f.bareSince === null).map((f) => center(f.points));
    const field = middles.reduce<Point2 | null>((a, b) => (a && near(a) <= near(b) ? a : b), null);
    const places: [string, Point2 | null][] = [["here", [focusX, focusZ]], ["crop", field], ["meadow", meadow(world)], ["forest", densestForest(world)]];
    const list: View[] = [];
    for (const [name, at] of places) if (at) for (const distance of [15, 40, 100, 260]) list.push({ name, at, distance });
    list.push({ name: "map", at: [0, 0], distance: world.resource(RtsCamera).maxDistance });
    for (const [name, at] of places.slice(1)) if (at) for (const without of ["blur", "grass", "shadows", "blur, grass and shadows"] as const) list.push({ name, at, distance: 40, without });
    if (field) for (const distance of [15, 40]) list.push({ name: "crop", at: field, distance, shadows: "soft" });
    if (field) list.push({ name: "crop", at: field, distance: 40, without: "crops" });
    list.push({ name: "meadow", at: places[2]![1]!, distance: 40, rain: true });
    return list;
}

/** The names the profiler has for all systems a plugin runs, its own and those of what it depends on. */
function systemsOf(plugin: Plugin, seen = new Set<Plugin>()): Set<string> {
    if (seen.has(plugin)) return new Set();
    seen.add(plugin);
    return new Set([...(plugin.systems ?? []).map((system) => `${plugin.name}/${system.name}`), ...(plugin.dependencies ?? []).flatMap((other) => [...systemsOf(other, seen)])]);
}

/** What holds the frames back, of the milliseconds each side takes in one. The processor does the rules and the picture in turn, the graphics card works beside it. */
export function bottleneck({ rules, picture, gpu }: { rules: number; picture: number; gpu: number }): string {
    if (gpu > rules + picture) return "the graphics card";
    return rules > picture ? "the rules of the game, on the processor" : "drawing, on the processor";
}

const ms = (value: number) => value.toFixed(1).padStart(6);

/** Go through the views, one frame at a time. `speed` is how fast time really went, `step` the milliseconds that 0.1 seconds of driving took,
 * `rules` and `picture` what the processor spends in a frame on the game itself and on showing it. */
function* measure(world: World): Generator<void> {
    const { settle, count } = world.resource(Bench);
    const camera = world.resource(RtsCamera);
    const blur = world.resource(DepthOfField);
    const vegetation = world.resource(Vegetation).settings;
    const weather = world.resource(Weather);
    const picture = world.resource(Picture);
    const store = world.resource(DiagnosticsStore);
    const timed = store.get("render/timestamp_query")?.value() === 1;
    const before = { focusX: camera.focusX, focusZ: camera.focusZ, distance: camera.distance, blur: blur.enabled, grass: vegetation.grass, shadows: picture.shadows, on: weather.on, forced: weather.forced };
    const switches = ({ without, shadows = before.shadows, rain }: Partial<View> = {}) => {
        const off = (what: string) => without?.includes(what) ?? false;
        blur.enabled = before.blur && !off("blur");
        setVegetation(world, { grass: off("grass") ? 0 : before.grass });
        picture.shadows = off("shadows") ? "off" : shadows;
        world.resource(Crops).hidden = off("crops");
        if (rain) setWeather(world, "rain");
        else Object.assign(weather, { on: before.on, forced: before.forced });
    };
    const passes = new Map<string, number>();
    const ofRules = systemsOf(SimPlugin);
    /** milliseconds in all the views together, and their frames */
    const total = { rules: 0, picture: 0, gpu: 0, frames: 0 };
    try {
        const { width, height } = typeof document === "undefined" ? { width: 0, height: 0 } : (document.querySelector("canvas") ?? { width: 0, height: 0 });
        const day = Math.floor((world.resource(Clock).elapsed / MONTH) * 10) / 10;
        print(world, "output", `${width}x${height}, ${world.resource(Vehicles).list.length} machines, ${world.resource(Fields).list.length} fields, map ${world.resource(Terrain).map?.settings.size} m, month ${day}, speed ${world.resource(Clock).speed}`);
        print(world, "output", `${"view".padEnd(38)}   fps   mean   1%   speed   step${timed ? "  rules picture    gpu" : ""}    ms`);
        for (const view of views(world)) {
            switches(view);
            Object.assign(camera, { focusX: view.at[0], focusZ: view.at[1], distance: view.distance });
            snapPose(world);
            for (let i = 0; i < settle; i++) yield;
            const times: number[] = [];
            const spent = { rules: 0, picture: 0, gpu: 0 };
            const from = shownTime(world);
            passes.clear();
            for (let i = 0; i < count; i++) {
                yield;
                times.push(world.time.rawDeltaTime * 1000);
                if (!timed) continue;
                spent.gpu += store.get("frame/elapsed_gpu")?.value() ?? 0;
                for (const { path, value } of timings(store, "/elapsed_gpu")) passes.set(path, (passes.get(path) ?? 0) + value);
                for (const { path, now } of outermost(timings(store, "/elapsed_cpu"))) spent[ofRules.has(path) ? "rules" : "picture"] += now;
            }
            for (const side of ["rules", "picture", "gpu"] as const) total[side] += spent[side];
            total.frames += count;
            times.sort((a, b) => a - b);
            const mean = times.reduce((sum, t) => sum + t, 0) / count;
            const pace = (shownTime(world) - from) / ((mean * count) / 1000 || 1);
            const name = `${view.name} ${Math.round(view.distance)} m${view.rain ? ", rain" : ""}${view.shadows ? `, ${view.shadows} shadows` : ""}${view.without ? `, no ${view.without}` : ""}`;
            const most = [...passes].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([path, sum]) => `${path} ${(sum / count).toFixed(1)}`);
            print(world, "output", `${name.padEnd(38)}${(1000 / mean).toFixed(0).padStart(6)} ${ms(mean)} ${ms(times.at(-2)!)} ${pace.toFixed(0).padStart(6)}× ${world.resource(Clock).stepCost.toFixed(2).padStart(6)}${timed ? ` ${ms(spent.rules / count)}  ${ms(spent.picture / count)} ${ms(spent.gpu / count)}  ${most.join(", ")}` : ""}`);
        }
        const parts = [...timings(store, "/elapsed_cpu")];
        const slow = [...parts].sort((a, b) => b.value - a.value).slice(0, 8);
        if (slow.length) print(world, "output", `On the processor, ${outermost(parts).reduce((sum, { value }) => sum + value, 0).toFixed(1)} ms a frame in all, and ${(store.get("frame/fence_wait")?.smoothed() ?? 0).toFixed(1)} ms waiting for the graphics card: ${slow.map(({ path, value }) => `${path} ${value.toFixed(2)}`).join(", ")}`);
        if (timed) {
            const [rules, picture, gpu] = [total.rules, total.picture, total.gpu].map((sum) => sum / total.frames) as [number, number, number];
            print(world, "output", `In a frame the rules take ${rules.toFixed(1)} ms, drawing ${picture.toFixed(1)} ms on the processor and ${gpu.toFixed(1)} ms on the graphics card. What takes longest is ${bottleneck({ rules, picture, gpu })}.`);
        }
        print(world, "output", timed ? "Done: select the lines above and copy them." : "Done. For times on the graphics card, load the page with ?profile in the address.");
    } finally {
        switches();
        Object.assign(camera, { focusX: before.focusX, focusZ: before.focusZ, distance: before.distance });
    }
}

/** What the profiler has of one kind, each by its short name: smoothed, and in the last frame. */
function* timings(store: DiagnosticsStore, kind: "/elapsed_gpu" | "/elapsed_cpu"): Generator<{ path: string; value: number; now: number }> {
    for (const diagnostic of store.iter()) {
        const { path } = diagnostic.path;
        if (path.startsWith("render/") && path.endsWith(kind)) yield { path: path.slice(7, -kind.length).replaceAll("%2F", "/"), value: diagnostic.smoothed() ?? 0, now: diagnostic.value() ?? 0 };
    }
}

/** Those that are no part of another, whose time holds theirs: "Sky/Draw/clouds" is part of "Sky/Draw". */
export function outermost<T extends { path: string }>(all: Iterable<T>): T[] {
    const list = [...all];
    const paths = new Set(list.map(({ path }) => path));
    return list.filter(({ path }) => {
        for (let end = path.lastIndexOf("/"); end > 0; end = path.lastIndexOf("/", end - 1)) if (paths.has(path.slice(0, end))) return false;
        return true;
    });
}

/** Start measuring, or stop. */
export function toggleBench(world: World): string {
    const state = world.resource(Bench);
    if (state.running) {
        state.running.return(undefined);
        state.running = null;
        return "Stopped";
    }
    state.running = measure(world);
    return "Measuring for about a minute: leave the game alone. Type bench again to stop.";
}

/** Start on a large farm with so many machines, in place of a new game. For before the map is made. */
export function startOnFarm(world: World, machines: number): void {
    bareMap(world);
    Object.assign(world.resource(Terrain).settings, STRESS_LAND);
    world.resource(Bench).farm = machines;
}

export const BenchPlugin: Plugin = {
    name: "Bench",
    systems: [
        {
            name: "Bench/Run",
            update(world) {
                const state = world.resource(Bench);
                const terrain = world.resource(Terrain);
                if (state.farm && terrain.map?.settings.size === STRESS_LAND.size) {
                    const { machines, fields } = buildFarms(world, state.farm);
                    state.farm = 0;
                    print(world, "output", `${machines} machines, ${fields} fields`);
                }
                if (state.running?.next().done) state.running = null;
            },
        },
    ],
};
