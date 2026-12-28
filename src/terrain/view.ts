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
import { shownMap, Terrain } from ".";
import type { SampleRect } from "./deform";
import { CHUNK_CELLS, CHUNK_LODS, chunkGrid, chunkRanges, CHUNKS, type Heightmap, RESOLUTION, SEA_LEVEL } from "./generate";
import { SKIRT_CELLS, TERRAIN_DEFAULTS, TerrainMaterial, TerrainMaterialPlugin, terrainParameters, WATER } from "./material";
import { groundTextures, uploadGround } from "./textures";
import { ConnectPlugin } from "../protocol/local";

/** The entities that draw the ground and the water. */
export const TerrainView = {
    create: () => ({
        /** the ground: one entity per chunk, row by row, and the mesh of each level of detail */
        chunks: [] as number[],
        lods: [] as MeshHandle[],
        /** level each chunk is drawn at, and its lowest and highest ground (see chunkRanges) */
        chunkLod: new Int8Array(CHUNKS * CHUNKS).fill(-1),
        chunkRange: new Float32Array(CHUNKS * CHUNKS * 2),
        water: 0,
        material: null as MaterialHandle | null,
        /** what of the Terrain's `laid` is drawn */
        laid: -1,
    }),
};

/** Copy a rectangle of the heightmap to the GPU texture. */
function uploadHeights(world: World, map: Heightmap, [i0, j0, i1, j1]: SampleRect): void {
    const texture = groundTextures(world).heights;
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

/** Lay one ground chunk over the map. Its height only places the culling bounds (see chunkGrid); the shader sets the ground's. */
function placeChunk(world: World, map: Heightmap, k: number): void {
    const state = world.resource(TerrainView);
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
function layMap(world: World, map: Heightmap): void {
    const state = world.resource(TerrainView);
    const { size } = map.settings;
    state.chunkRange = chunkRanges(map);
    for (let k = 0; k < state.chunks.length; k++) placeChunk(world, map, k);
    if (state.water) world.storage(Transform).scale.set(state.water, size * 6, 0.1, size * 6);
    if (state.material) world.resource(TerrainMaterial).update(state.material, terrainParameters(map.settings));
}

/** Widen the height ranges of the chunks around some samples, so that raised or lowered ground isn't culled. */
function widenChunks(world: World, map: Heightmap, [i0, j0, i1, j1]: SampleRect): void {
    const range = world.resource(TerrainView).chunkRange;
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
            placeChunk(world, map, k);
        }
}

/** Draw the ground as it is now, as far as it changed. */
export function showTerrain(world: World): void {
    const terrain = world.resource(Terrain);
    const state = world.resource(TerrainView);
    const map = shownMap(world);
    if (!map) return;
    const { touched, laid } = terrain;
    terrain.touched = null;
    if (touched) uploadHeights(world, map, touched);
    if (laid !== state.laid) {
        state.laid = laid;
        layMap(world, map);
    } else if (touched) widenChunks(world, map, touched);
}

/** Chunks this many of their own widths away are drawn in full; each doubling halves the detail. */
const LOD_DISTANCE = 3;

/** Pick each chunk's level of detail for a camera at `eye`. */
export function updateChunks(world: World, eye: readonly [number, number, number]): void {
    const state = world.resource(TerrainView);
    const { map } = world.resource(Terrain);
    if (!map) return;
    const { size } = map.settings;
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

export const TerrainViewPlugin: Plugin = {
    name: "TerrainView",
    dependencies: [ConnectPlugin, TerrainMaterialPlugin],
    initialize(world) {
        const state = world.resource(TerrainView);
        groundTextures(world);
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
        showTerrain(world);
    },
    systems: [
        // After the tools that shape the ground.
        { name: "Terrain/Show", last: true, update: showTerrain },
        // Runs in the draw group, after everything that changes the ground this frame.
        { name: "Terrain/Upload", group: "draw", update: uploadGround },
    ],
};
