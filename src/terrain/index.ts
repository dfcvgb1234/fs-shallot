import type { Plugin, World } from "@dylanebert/shallot";
import { seedChance } from "../sim/chance";
import {
    DEFAULT_SETTINGS,
    generateHeightmap,
    type Heightmap,
    RESOLUTION,
    type TerrainSettings,
    waterDistanceField,
} from "./generate";
import { applyBrush, type Brush, DEFORM_RANGE, heightRange, type SampleRect, type Stroke } from "./deform";
import { Ground } from "./ground";
export * from "./deform";
export * from "./generate";
export * from "./ground";

/** The current world: its settings and heightmap. `./view` draws it. */
export const Terrain = {
    create: () => ({
        /** what the controls edit; `requestRegenerate` applies it */
        settings: { ...DEFAULT_SETTINGS, seed: randomSeed() } as TerrainSettings,
        map: null as Heightmap | null,
        /** time to regenerate at (seconds of world time), or -1 for none pending */
        pendingAt: -1,
        /** bumped after every regenerate, so the UI and camera can notice */
        version: 0,
        /** milliseconds the last heightmap took to generate */
        generateMs: 0,
        /** samples of the ground on show changed since `./view` last drew it, or null */
        touched: null as SampleRect | null,
        /** samples of the real ground that were edited since the page's copy of it was last brought up to date (../sim/copy), or null */
        moved: null as SampleRect | null,
        /** bumped when the size, the surface lines or the range of heights may have changed as a whole */
        laid: 0,
        /** background generator; null where workers are unavailable (tests), which build inline */
        worker: null as Worker | null,
        /** id of the request in flight, or 0 */
        inFlight: 0,
        nextId: 1,
        /** a finished heightmap waiting to be applied by the next frame */
        ready: null as { map: Heightmap; ms: number } | null,
        /** the generated heights, before any edits; `map.heights` = base + offsets */
        base: null as Float32Array | null,
        /** the deformation layer: meters added to each base sample by the terrain tools */
        offsets: new Float32Array(RESOLUTION * RESOLUTION),
        /** the seed and size the edits were made on: a new seed or size clears them */
        editsFor: null as { seed: number; size: number } | null,
        /** whether any sample has been edited */
        edited: false,
        /** bumped on every edit, every frame of a stroke: things standing on the ground follow it */
        shape: 0,
        /** bumped when a stroke ends or edits are reset: slower things (crops, stats) catch up then */
        settled: 0,
        /** edits since the last settle */
        unsettled: false,
        /**
         * ground edited since crops last caught up with it: x0, z0, x1, z1 in meters, or null. The Fields plugin
         * clears it once it has grown the crops there again.
         */
        reshaped: null as [number, number, number, number] | null,
        /**
         * The ground as planned, shown in place of the real one while planning: what is seen, pointed at and stood
         * on. Crops, soil and statistics keep to `map`. Null when the real ground shows.
         */
        shown: null as Heightmap | null,
        /** meters the planned ground is above the real one: shown = map + planned */
        planned: new Float32Array(0),
    }),
};

/** The ground to draw, point at and stand things on: the planned one while planning, else the real one. */
export function shownMap(world: World): Heightmap | null {
    const { shown, map } = world.resource(Terrain);
    return shown ?? map;
}

/** Show the ground `planned` meters above the real one at each sample, or the real ground again with null. */
export function previewTerrain(world: World, planned: Float32Array | null): void {
    const state = world.resource(Terrain);
    if (!state.map || (!planned && !state.shown)) return;
    state.shown = null;
    if (planned) {
        state.planned = planned.slice();
        state.shown = raised(state.map, state.planned);
    }
    touch(state, WHOLE);
    state.laid++;
    state.shape++;
}

function raised(map: Heightmap, by: Float32Array): Heightmap {
    const heights = map.heights.map((h, k) => h + by[k]!);
    const [min, max] = heightRange(heights);
    return { ...map, heights, min, max };
}

/** Height changes at some of the heightmap's samples. */
export interface Earthwork {
    index: Uint32Array;
    /** meters, per sample */
    change: Float32Array;
}

/**
 * Move the real ground by `share` of an earthwork's changes. A planned ground on show stays as it is: that much
 * less is left to do. Call `settleTerrain` when the work is done.
 */
export function moveEarth(world: World, { index, change }: Earthwork, share: number): void {
    const state = world.resource(Terrain);
    const { map, base, offsets, shown, planned } = state;
    if (!map || !base || index.length === 0) return;
    const rect: SampleRect = [RESOLUTION, RESOLUTION, 0, 0];
    for (let n = 0; n < index.length; n++) {
        const k = index[n]!;
        const by = change[n]! * share;
        map.heights[k] = map.heights[k]! + by;
        offsets[k] = map.heights[k]! - base[k]!;
        if (shown) planned[k] = planned[k]! - by;
        const i = k % RESOLUTION;
        const j = (k - i) / RESOLUTION;
        rect[0] = Math.min(rect[0], i);
        rect[1] = Math.min(rect[1], j);
        rect[2] = Math.max(rect[2], i);
        rect[3] = Math.max(rect[3], j);
    }
    noteReshaped(world, map, rect);
    state.edited = true;
    state.unsettled = true;
    if (shown) return;
    widenRange(map, rect);
    touch(state, rect);
    state.shape++;
}

export function randomSeed(): number {
    return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

/** Build the world now, on this thread, from `settings` (or the current settings). `generate` may hand over a map made before, which becomes the world's own. */
export function regenerate(world: World, settings?: Partial<TerrainSettings>, generate: (settings: TerrainSettings) => Heightmap = generateHeightmap): Heightmap {
    const state = world.resource(Terrain);
    if (settings) Object.assign(state.settings, settings);
    const start = performance.now();
    const map = generate(state.settings);
    state.pendingAt = -1;
    applyMap(world, map, performance.now() - start);
    return map;
}

/**
 * Install a finished heightmap: what `./view` draws follows. The terrain edits
 * (the deformation layer) are added on top, unless the map has a new seed or size, which clears them.
 */
function applyMap(world: World, generated: Heightmap, ms: number): void {
    const state = world.resource(Terrain);
    const { seed, size } = generated.settings;
    seedChance(world, seed);
    state.base = new Float32Array(generated.heights);
    if (!state.editsFor || state.editsFor.seed !== seed || state.editsFor.size !== size) {
        state.offsets.fill(0);
        state.edited = false;
        state.planned.fill(0);
        state.editsFor = { seed, size };
    }
    let map = generated;
    if (state.edited) {
        const heights = generated.heights;
        const [low, high] = DEFORM_RANGE;
        for (let k = 0; k < heights.length; k++)
            heights[k] = Math.max(low, Math.min(high, state.base[k]! + state.offsets[k]!));
        const [min, max] = heightRange(heights);
        map = { ...generated, heights, waterDistance: waterDistanceField(heights, size), min, max };
    }
    state.generateMs = ms;
    state.map = map;
    state.unsettled = false;
    state.reshaped = null;
    state.version++;
    if (state.shown) state.shown = raised(map, state.planned);
    touch(state, WHOLE);
    state.laid++;
}

const WHOLE: SampleRect = [0, 0, RESOLUTION - 1, RESOLUTION - 1];

/** Note that samples of the ground on show changed, for it to be drawn. */
function touch(state: ReturnType<typeof Terrain.create>, rect: SampleRect): void {
    state.touched = around(state.touched, rect);
}

/** The smallest rectangle with both in it. */
export const around = (a: SampleRect | null, b: SampleRect): SampleRect =>
    a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : [...b];

/**
 * Apply a terrain tool at ground point `at` for `dt` seconds: edit the heights, record the change in the
 * deformation layer. While the planned ground shows, that is shaped instead.
 * `share` holds the brush back at some points, from 1 (not at all) to 0. Returns whether anything changed.
 */
export function deformTerrain(world: World, at: readonly [number, number], brush: Brush, stroke: Stroke, dt: number, share?: (x: number, z: number) => number): boolean {
    const state = world.resource(Terrain);
    const map = state.map;
    if (!map || !state.base) return false;
    if (state.shown) {
        const { shown } = state;
        const rect = applyBrush(shown.heights, map.heights, state.planned, map.settings.size, at, brush, stroke, dt, share);
        if (!rect) return false;
        widenRange(shown, rect);
        touch(state, rect);
        state.shape++;
        return true;
    }
    const rect = applyBrush(map.heights, state.base, state.offsets, map.settings.size, at, brush, stroke, dt, share);
    if (!rect) return false;
    widenRange(map, rect);
    touch(state, rect);
    noteReshaped(world, map, rect);
    state.edited = true;
    state.unsettled = true;
    state.shape++;
    return true;
}

/** Remember that crops on a rectangle of samples need another look. An edited sample shapes the cells around it. */
function noteReshaped(world: World, map: Heightmap, rect: SampleRect): void {
    const state = world.resource(Terrain);
    state.moved = around(state.moved, rect);
    const [i0, j0, i1, j1] = rect;
    const { size } = map.settings;
    const at = (i: number) => (i / (RESOLUTION - 1) - 0.5) * size;
    const was = state.reshaped ?? [Infinity, Infinity, -Infinity, -Infinity];
    state.reshaped = [
        Math.min(was[0], at(i0 - 1)),
        Math.min(was[1], at(j0 - 1)),
        Math.max(was[2], at(i1 + 1)),
        Math.max(was[3], at(j1 + 1)),
    ];
}

/** While a stroke runs, widen the map's range of heights to what the brush made. `settleTerrain` tightens it again. */
function widenRange(map: Heightmap, [i0, j0, i1, j1]: SampleRect): void {
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const h = map.heights[j * RESOLUTION + i]!;
            if (h < map.min) map.min = h;
            if (h > map.max) map.max = h;
        }
}

/**
 * After a stroke: recompute what depends on the whole map (distance to water, height range), and bump `settled` so crops and statistics catch up.
 */
export function settleTerrain(world: World): void {
    const state = world.resource(Terrain);
    const map = state.map;
    if (!map || !state.unsettled) return;
    state.unsettled = false;
    map.waterDistance = waterDistanceField(map.heights, map.settings.size);
    [map.min, map.max] = heightRange(map.heights);
    state.laid++;
    state.settled++;
}

/** Remove every terrain edit: back to the generated ground. */
export function resetTerrainEdits(world: World): void {
    const state = world.resource(Terrain);
    const map = state.map;
    if (!map || !state.base || !state.edited) return;
    map.heights.set(state.base);
    state.offsets.fill(0);
    state.edited = false;
    touch(state, WHOLE);
    noteReshaped(world, map, WHOLE);
    state.unsettled = true;
    state.shape++;
    settleTerrain(world);
}

/**
 * Regenerate soon from the current settings, in the background where workers exist. Slider drags
 * call this on every step; requests wait `delay` seconds and while one build is in flight, so only
 * the latest settings get built.
 */
export function requestRegenerate(world: World, settings?: Partial<TerrainSettings>, delay = 0.05): void {
    const state = world.resource(Terrain);
    if (settings) Object.assign(state.settings, settings);
    state.pendingAt = world.time.realElapsed + delay;
}

function startWorker(world: World): Worker | null {
    if (typeof Worker === "undefined" || typeof window === "undefined") return null;
    const state = world.resource(Terrain);
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<{ id: number; map: Heightmap; ms: number }>) => {
        const { id, map, ms } = event.data;
        if (id === state.inFlight) state.inFlight = 0;
        state.ready = { map, ms };
    };
    worker.onerror = (event) => {
        console.error("terrain worker failed; building on the main thread from now on", event.message);
        state.worker = null;
        state.inFlight = 0;
        state.pendingAt = 0;
    };
    world.own({ destroy: () => worker.terminate() });
    return worker;
}

/** Only the surface lines changed: no need to regenerate. */
export function applySurfaces(world: World): void {
    const state = world.resource(Terrain);
    if (state.map) Object.assign(state.map.settings, pickSurfaces(state.settings));
    state.laid++;
    state.version++;
}

function pickSurfaces(s: TerrainSettings) {
    return { beachHeight: s.beachHeight, rockLine: s.rockLine, snowLine: s.snowLine };
}

export const TerrainPlugin: Plugin = {
    name: "Terrain",
    initialize(world) {
        const state = world.resource(Terrain);
        // A saved farm brings its own (see ../sim/save).
        if (!state.map) regenerate(world);
        state.worker = startWorker(world);
    },
    systems: [
        {
            name: "Terrain/Regenerate",
            update(world) {
                const state = world.resource(Terrain);
                if (state.ready) {
                    applyMap(world, state.ready.map, state.ready.ms);
                    state.ready = null;
                }
                if (state.pendingAt < 0 || world.time.realElapsed < state.pendingAt) return;
                if (!state.worker) {
                    regenerate(world);
                    return;
                }
                if (state.inFlight) return; // the newest settings go out when this one lands
                state.pendingAt = -1;
                state.inFlight = state.nextId++;
                state.worker.postMessage({ id: state.inFlight, settings: { ...state.settings } });
            },
        },
    ],
};
