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
} from "./generate";
import {
    TERRAIN_DEFAULTS,
    TerrainMaterial,
    TerrainMaterialPlugin,
    ROAD_CELLS,
    ROAD_FAR,
    TerrainTexture,
    terrainParameters,
} from "./material";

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

/** Install a finished heightmap: CPU copy, GPU texture, scale and shader parameters. */
function applyMap(world: World, map: Heightmap, ms: number): void {
    const state = world.resource(Terrain);
    state.generateMs = ms;
    state.map = map;
    state.version++;

    const texture = world.resource(TerrainTexture).heights;
    if (texture) {
        world.gpu.device.queue.writeTexture(
            { texture },
            map.heights,
            { bytesPerRow: RESOLUTION * 4 },
            [RESOLUTION, RESOLUTION],
        );
    }
    applySize(world, map);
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
