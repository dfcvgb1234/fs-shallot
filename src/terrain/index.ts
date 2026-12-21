import {
    Materials,
    Meshes,
    MeshInstance,
    MeshMaterial,
    type Plugin,
    StandardMaterial,
    Transform,
    type World,
} from "@dylanebert/shallot";
import type { MaterialHandle } from "@dylanebert/shallot/standard/rendering";
import {
    DEFAULT_SETTINGS,
    generateHeightmap,
    type Heightmap,
    RESOLUTION,
    SEA_LEVEL,
    type TerrainSettings,
    terrainGrid,
    waterDistanceField,
} from "./generate";
import { applyBrush, type Brush, DEFORM_RANGE, heightRange, type SampleRect, type Stroke } from "./deform";
import {
    TERRAIN_DEFAULTS,
    TerrainMaterial,
    TerrainMaterialPlugin,
    ROAD_CELLS,
    ROAD_FAR,
    TerrainTexture,
    terrainParameters,
} from "./material";

export * from "./deform";
export * from "./generate";
export { ROAD_CELLS, ROAD_FAR } from "./material";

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
        ground: 0,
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
    }),
};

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
    state.version++;
    uploadHeights(world, map, [0, 0, RESOLUTION - 1, RESOLUTION - 1]);
    applySize(world, map);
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
 * deformation layer, and update the GPU texture. Returns whether anything changed.
 */
export function deformTerrain(world: World, at: readonly [number, number], brush: Brush, stroke: Stroke, dt: number): boolean {
    const state = world.resource(Terrain);
    const map = state.map;
    if (!map || !state.base) return false;
    const rect = applyBrush(map.heights, state.base, state.offsets, map.settings.size, at, brush, stroke, dt);
    if (!rect) return false;
    // Widen the known range at once (it only bounds culling); `settleTerrain` tightens it.
    const [i0, j0, i1, j1] = rect;
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const h = map.heights[j * RESOLUTION + i]!;
            if (h < map.min) map.min = h;
            if (h > map.max) map.max = h;
        }
    uploadHeights(world, map, rect);
    state.edited = true;
    state.unsettled = true;
    state.shape++;
    return true;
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
    applySize(world, map);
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

/** Scale the ground grid and water to the map, and pass the surface lines to the shader. */
function applySize(world: World, map: Heightmap): void {
    const state = world.resource(Terrain);
    const { size } = map.settings;
    const transform = world.storage(Transform);
    if (state.ground) {
        // y scale only widens the culling bounds (see terrainGrid); the shader sets heights.
        const reach = Math.max(Math.abs(map.min), Math.abs(map.max), 1) + 1;
        transform.scale.set(state.ground, size, reach, size);
    }
    if (state.water) transform.scale.set(state.water, size * 6, 0.1, size * 6);
    if (state.material)
        world.resource(TerrainMaterial).update(state.material, terrainParameters(map.settings));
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
        const fieldIds = world.gpu.device.createTexture({
            label: "field ids",
            size: [RESOLUTION, RESOLUTION],
            format: "r32float",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        world.own(fieldIds);
        world.resource(TerrainTexture).fieldIds = fieldIds;
        const harvest = world.gpu.device.createTexture({
            label: "harvest mask",
            size: [RESOLUTION, RESOLUTION],
            format: "r32float",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        world.own(harvest);
        world.resource(TerrainTexture).harvest = harvest;
        const roads = world.gpu.device.createTexture({
            label: "road distances",
            size: [ROAD_CELLS + 1, ROAD_CELLS + 1],
            format: "rg32float",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        });
        world.own(roads);
        world.resource(TerrainTexture).roads = roads;
        // No roads yet: far from any road everywhere.
        world.gpu.device.queue.writeTexture(
            { texture: roads },
            new Float32Array((ROAD_CELLS + 1) * (ROAD_CELLS + 1) * 2).fill(ROAD_FAR),
            { bytesPerRow: (ROAD_CELLS + 1) * 8 },
            [ROAD_CELLS + 1, ROAD_CELLS + 1],
        );
        // Textures start zeroed: no fields, nothing harvested.

        const ground = world.create();
        world.add(ground, Transform);
        world.add(ground, MeshInstance, {
            mesh: world.resource(Meshes).add({ name: "terrain", ...terrainGrid() }),
        });
        state.material = world.resource(TerrainMaterial).add(TERRAIN_DEFAULTS);
        world.add(ground, MeshMaterial, state.material);
        state.ground = ground;

        const water = world.create();
        world.add(water, Transform, { translation: [0, SEA_LEVEL - 0.05, 0] });
        // MeshInstance's default mesh is a unit cube; flattened, it is the water surface.
        world.add(water, MeshInstance);
        world.add(
            water,
            MeshMaterial,
            world.resource(Materials).add(
                StandardMaterial({
                    baseColor: [0.06, 0.22, 0.34, 1],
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
