import {
    Materials,
    Meshes,
    type MeshHandle,
    MeshInstance,
    MeshMaterial,
    type Plugin,
    StandardMaterial,
    Transform,
    type World,
} from "@dylanebert/shallot";
import type { MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import {
    CHUNK_CELLS,
    CHUNK_LODS,
    chunkGrid,
    chunkRanges,
    CHUNKS,
    DEFAULT_SETTINGS,
    generateHeightmap,
    type Heightmap,
    RESOLUTION,
    SEA_LEVEL,
    type TerrainSettings,
    waterDistanceField,
} from "./generate";
import { applyBrush, type Brush, DEFORM_RANGE, heightRange, type SampleRect, type Stroke } from "./deform";
import { Ground } from "./ground";
import {
    TERRAIN_DEFAULTS,
    TerrainMaterial,
    TerrainMaterialPlugin,
    SKIRT_CELLS,
    TerrainTexture,
    terrainParameters,
    WATER,
} from "./material";

export * from "./deform";
export * from "./generate";
export * from "./ground";

/** The current world: its settings, heightmap (for CPU queries) and the entities that draw it. */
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
        /** the ground: one entity per chunk, row by row, and the mesh of each level of detail */
        chunks: [] as number[],
        lods: [] as MeshHandle[],
        /** level each chunk is drawn at, and its lowest and highest ground (see chunkRanges) */
        chunkLod: new Int8Array(CHUNKS * CHUNKS).fill(-1),
        chunkRange: new Float32Array(CHUNKS * CHUNKS * 2),
        water: 0,
        material: null as MaterialHandle | null,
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
    const map = shownMap(world)!;
    uploadHeights(world, map, [0, 0, RESOLUTION - 1, RESOLUTION - 1]);
    applySize(world, map);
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
    widenBounds(world, map, rect);
    uploadHeights(world, map, rect);
    state.shape++;
}

export function randomSeed(): number {
    return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

/** Build the world now, on this thread, from `settings` (or the current settings). */
export function regenerate(world: World, settings?: Partial<TerrainSettings>): Heightmap {
    const state = world.resource(Terrain);
    if (settings) Object.assign(state.settings, settings);
    const start = performance.now();
    const map = generateHeightmap(state.settings);
    state.pendingAt = -1;
    applyMap(world, map, performance.now() - start);
    return map;
}

/**
 * Install a finished heightmap: CPU copy, GPU texture, scale and shader parameters. The terrain edits
 * (the deformation layer) are added on top, unless the map has a new seed or size, which clears them.
 */
function applyMap(world: World, generated: Heightmap, ms: number): void {
    const state = world.resource(Terrain);
    const { seed, size } = generated.settings;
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
    uploadHeights(world, state.shown ?? map, [0, 0, RESOLUTION - 1, RESOLUTION - 1]);
    applySize(world, state.shown ?? map);
}

/** Copy a rectangle of the heightmap to the GPU texture. */
function uploadHeights(world: World, map: Heightmap, [i0, j0, i1, j1]: SampleRect): void {
    const texture = world.resource(TerrainTexture).heights;
    if (!texture) return;
    const width = i1 - i0 + 1;
    const rows = j1 - j0 + 1;
    let data = map.heights.subarray(j0 * RESOLUTION, (j1 + 1) * RESOLUTION);
    if (width !== RESOLUTION) {
        data = new Float32Array(width * rows);
        for (let j = j0; j <= j1; j++)
            data.set(map.heights.subarray(j * RESOLUTION + i0, j * RESOLUTION + i1 + 1), (j - j0) * width);
    }
    world.gpu.device.queue.writeTexture(
        { texture, origin: [i0, j0] },
        data,
        { bytesPerRow: width * 4 },
        [width, rows],
    );
}

/**
 * Apply a terrain tool at ground point `at` for `dt` seconds: edit the heights, record the change in the
 * deformation layer, and update the GPU texture. While the planned ground shows, that is shaped instead.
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
        widenBounds(world, shown, rect);
        uploadHeights(world, shown, rect);
        state.shape++;
        return true;
    }
    const rect = applyBrush(map.heights, state.base, state.offsets, map.settings.size, at, brush, stroke, dt, share);
    if (!rect) return false;
    widenBounds(world, map, rect);
    uploadHeights(world, map, rect);
    noteReshaped(world, map, rect);
    state.edited = true;
    state.unsettled = true;
    state.shape++;
    return true;
}

/** Remember that crops on a rectangle of samples need another look. An edited sample shapes the cells around it. */
function noteReshaped(world: World, map: Heightmap, [i0, j0, i1, j1]: SampleRect): void {
    const state = world.resource(Terrain);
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

/**
 * While a stroke runs, widen the height ranges of the map and of the chunks the brush touches, so that raised or
 * lowered ground isn't culled. `settleTerrain` tightens them again.
 */
function widenBounds(world: World, map: Heightmap, [i0, j0, i1, j1]: SampleRect): void {
    const state = world.resource(Terrain);
    const range = state.chunkRange;
    // Neighbouring chunks share the samples along their border.
    const first = (i: number) => Math.max(0, Math.floor((i - 1) / CHUNK_CELLS));
    const last = (i: number) => Math.min(CHUNKS - 1, Math.floor(i / CHUNK_CELLS));
    for (let cj = first(j0); cj <= last(j1); cj++)
        for (let ci = first(i0); ci <= last(i1); ci++) {
            const k = cj * CHUNKS + ci;
            for (let j = Math.max(j0, cj * CHUNK_CELLS); j <= Math.min(j1, (cj + 1) * CHUNK_CELLS); j++)
                for (let i = Math.max(i0, ci * CHUNK_CELLS); i <= Math.min(i1, (ci + 1) * CHUNK_CELLS); i++) {
                    const h = map.heights[j * RESOLUTION + i]!;
                    if (h < range[k * 2]!) range[k * 2] = h;
                    if (h > range[k * 2 + 1]!) range[k * 2 + 1] = h;
                }
            map.min = Math.min(map.min, range[k * 2]!);
            map.max = Math.max(map.max, range[k * 2 + 1]!);
            placeChunk(world, map, k);
        }
}

/**
 * After a stroke: recompute what depends on the whole map (distance to water, height range, culling
 * bounds), and bump `settled` so crops and statistics catch up.
 */
export function settleTerrain(world: World): void {
    const state = world.resource(Terrain);
    const map = state.map;
    if (!map || !state.unsettled) return;
    state.unsettled = false;
    map.waterDistance = waterDistanceField(map.heights, map.settings.size);
    [map.min, map.max] = heightRange(map.heights);
    applySize(world, state.shown ?? map);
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
    uploadHeights(world, map, [0, 0, RESOLUTION - 1, RESOLUTION - 1]);
    noteReshaped(world, map, [0, 0, RESOLUTION - 1, RESOLUTION - 1]);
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

/** Lay one ground chunk over the map. Its height only places the culling bounds (see chunkGrid); the shader sets the ground's. */
function placeChunk(world: World, map: Heightmap, k: number): void {
    const state = world.resource(Terrain);
    const chunk = state.chunks[k];
    if (chunk === undefined) return;
    const { size } = map.settings;
    const transform = world.storage(Transform);
    const side = size / CHUNKS;
    const low = state.chunkRange[k * 2]! - (size / (RESOLUTION - 1)) * SKIRT_CELLS;
    const high = state.chunkRange[k * 2 + 1]!;
    transform.translation.set(chunk, ((k % CHUNKS) + 0.5) * side - size / 2, (low + high) / 2, (Math.floor(k / CHUNKS) + 0.5) * side - size / 2);
    transform.scale.set(chunk, side, (high - low) / 2 + 1, side);
}

/** Lay the ground chunks and water over the map, and pass the surface lines to the shader. */
function applySize(world: World, map: Heightmap): void {
    const state = world.resource(Terrain);
    const { size } = map.settings;
    const transform = world.storage(Transform);
    state.chunkRange = chunkRanges(map);
    for (let k = 0; k < state.chunks.length; k++) placeChunk(world, map, k);
    if (state.water) transform.scale.set(state.water, size * 6, 0.1, size * 6);
    if (state.material)
        world.resource(TerrainMaterial).update(state.material, terrainParameters(map.settings));
}

/** Chunks this many of their own widths away are drawn in full; each doubling halves the detail. */
const LOD_DISTANCE = 3;

/** Pick each chunk's level of detail for a camera at `eye`. */
export function updateChunks(world: World, eye: readonly [number, number, number]): void {
    const state = world.resource(Terrain);
    if (!state.map) return;
    const size = state.map.settings.size;
    const side = size / CHUNKS;
    const mesh = world.storage(MeshInstance).mesh;
    for (const [k, chunk] of state.chunks.entries()) {
        const x = ((k % CHUNKS) + 0.5) * side - size / 2;
        const z = (Math.floor(k / CHUNKS) + 0.5) * side - size / 2;
        const dx = Math.max(0, Math.abs(eye[0] - x) - side / 2);
        const dy = Math.max(0, state.chunkRange[k * 2]! - eye[1], eye[1] - state.chunkRange[k * 2 + 1]!);
        const dz = Math.max(0, Math.abs(eye[2] - z) - side / 2);
        const distance = Math.hypot(dx, dy, dz) / (side * LOD_DISTANCE);
        const lod = distance < 1 ? 0 : Math.min(CHUNK_LODS - 1, 1 + Math.floor(Math.log2(distance)));
        if (state.chunkLod[k] === lod) continue;
        state.chunkLod[k] = lod;
        mesh.set(chunk, state.lods[lod]!);
    }
}

/** Only the surface lines changed: update the shader without regenerating. */
export function applySurfaces(world: World): void {
    const state = world.resource(Terrain);
    if (state.map) Object.assign(state.map.settings, pickSurfaces(state.settings));
    if (state.material)
        world.resource(TerrainMaterial).update(state.material, terrainParameters(state.settings));
    state.version++;
}

function pickSurfaces(s: TerrainSettings) {
    return { beachHeight: s.beachHeight, rockLine: s.rockLine, snowLine: s.snowLine };
}

export const TerrainPlugin: Plugin = {
    name: "Terrain",
    dependencies: [TerrainMaterialPlugin],
    initialize(world) {
        const state = world.resource(Terrain);

        const texture = world.gpu.device.createTexture({
            label: "terrain heights",
            size: [RESOLUTION, RESOLUTION],
            format: "r32float",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        world.own(texture);
        world.resource(TerrainTexture).heights = texture;
        const ground = world.resource(Ground);
        ground.cover.initialize(world);
        ground.looks.initialize(world);
        ground.roads.initialize(world);
        ground.areas.initialize(world);
        ground.overlay.initialize(world);

        state.material = world.resource(TerrainMaterial).add(TERRAIN_DEFAULTS);
        for (let lod = 0; lod < CHUNK_LODS; lod++)
            state.lods.push(world.resource(Meshes).add({ name: `ground ${lod}`, ...chunkGrid(lod) }));
        for (let k = 0; k < CHUNKS * CHUNKS; k++) {
            const chunk = world.create();
            world.add(chunk, Transform);
            world.add(chunk, MeshInstance, { mesh: state.lods[CHUNK_LODS - 1]! });
            world.add(chunk, MeshMaterial, state.material);
            state.chunks.push(chunk);
        }

        const water = world.create();
        world.add(water, Transform, { translation: [0, SEA_LEVEL - 0.05, 0] });
        // MeshInstance's default mesh is a unit cube; flattened, it is the water surface.
        world.add(water, MeshInstance);
        world.add(
            water,
            MeshMaterial,
            world.resource(Materials).add(
                StandardMaterial({
                    baseColor: [...WATER, 1],
                    perceptualRoughness: 0.15,
                }),
            ),
        );
        state.water = water;

        regenerate(world);
        state.worker = startWorker(world);
    },
    systems: [
        {
            // Runs in the draw group, after everything that changes the ground this frame.
            name: "Terrain/Upload",
            group: "draw",
            update(world) {
                const ground = world.resource(Ground);
                ground.cover.upload(world);
                ground.looks.upload(world);
                ground.roads.upload(world);
                ground.areas.upload(world);
                ground.overlay.upload(world);
            },
        },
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
