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
import {
    generateHeightmap,
    type Heightmap,
    RESOLUTION,
    SEA_LEVEL,
    terrainGrid,
    WORLD_SIZE,
} from "./generate";
import {
    TERRAIN_DEFAULTS,
    TerrainMaterial,
    TerrainMaterialPlugin,
    TerrainTexture,
} from "./material";

export * from "./generate";

/** The current world: its heightmap (for CPU queries) and the entities that draw it. */
export const Terrain = {
    create: () => ({
        map: null as Heightmap | null,
        ground: 0,
        water: 0,
    }),
};

export function randomSeed(): number {
    return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

/** Replace the world with one generated from `seed`. Only the heightmap texture changes. */
export function regenerate(world: World, seed: number): Heightmap {
    const map = generateHeightmap(seed);
    world.resource(Terrain).map = map;
    const texture = world.resource(TerrainTexture).heights;
    if (texture) {
        world.gpu.device.queue.writeTexture(
            { texture },
            map.heights,
            { bytesPerRow: RESOLUTION * 4 },
            [RESOLUTION, RESOLUTION],
        );
    }
    return map;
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
        regenerate(world, randomSeed());

        const ground = world.create();
        world.add(ground, Transform);
        world.add(ground, MeshInstance, {
            mesh: world.resource(Meshes).add({ name: "terrain", ...terrainGrid() }),
        });
        world.add(ground, MeshMaterial, world.resource(TerrainMaterial).add(TERRAIN_DEFAULTS));
        state.ground = ground;

        const water = world.create();
        world.add(water, Transform, {
            translation: [0, SEA_LEVEL - 0.05, 0],
            scale: [WORLD_SIZE * 4, 0.1, WORLD_SIZE * 4],
        });
        // MeshInstance's default mesh is a unit cube; flattened, it is the sea.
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
    },
};
