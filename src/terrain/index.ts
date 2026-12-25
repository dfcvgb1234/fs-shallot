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
} from "./generate";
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

/** Lay the ground chunks and water over the map, and pass the surface lines to the shader. */
function applySize(world: World, map: Heightmap): void {
    const state = world.resource(Terrain);
    const { size } = map.settings;
    const transform = world.storage(Transform);
    state.chunkRange = chunkRanges(map);
    const side = size / CHUNKS;
    const skirt = (size / (RESOLUTION - 1)) * SKIRT_CELLS;
    for (const [k, chunk] of state.chunks.entries()) {
        const x = ((k % CHUNKS) + 0.5) * side - size / 2;
        const z = (Math.floor(k / CHUNKS) + 0.5) * side - size / 2;
        // Height only places the culling bounds (see chunkGrid); the shader sets the ground's.
        const low = state.chunkRange[k * 2]! - skirt;
        const high = state.chunkRange[k * 2 + 1]!;
        transform.translation.set(chunk, x, (low + high) / 2, z);
        transform.scale.set(chunk, side, (high - low) / 2 + 1, side);
    }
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
        ground.roads.initialize(world);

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
                ground.roads.upload(world);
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
