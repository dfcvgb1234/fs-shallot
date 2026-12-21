import type { World } from "@dylanebert/shallot";
import {
    lit,
    MaterialPlugin,
    materialLayout,
    materialType,
} from "@dylanebert/shallot/standard/rendering";
import tgpu from "typegpu";
import * as d from "typegpu/data";
import * as std from "typegpu/std";
import { DEFAULT_SETTINGS, RESOLUTION, SEA_LEVEL, type TerrainSettings } from "./generate";

/** GPU-side copy of the heightmap; written by the Terrain plugin. */
export const TerrainTexture = {
    create: () => ({
        heights: null as GPUTexture | null,
        /** field id per heightmap sample (0 = no field); written by the Fields plugin */
        fieldIds: null as GPUTexture | null,
    }),
};

const layout = materialLayout(
    d.struct({
        seaLevel: d.f32,
        sandTop: d.f32,
        grassTop: d.f32,
        stoneTop: d.f32,
        blend: d.f32,
        /** world distance between heightmap samples, for normals */
        cellSize: d.f32,
        /** id of the selected field, highlighted; 0 = none */
        selectedField: d.f32,
    }),
    {
        heights: { type: "texture", filterable: false },
        fieldIds: { type: "texture", filterable: false },
    },
);

const CELLS = RESOLUTION - 1;

/** Height at an integer texel, clamped to the map. */
const heightTexel = tgpu.fn(
    [d.vec2i],
    d.f32,
)((texel) => {
    "use gpu";
    const c = std.clamp(texel, d.vec2i(0), d.vec2i(CELLS));
    return std.textureLoad(layout.$.heights, c, 0).r;
});

/** Cheap hash of a 2D lattice point to [0, 1). */
const hash2 = tgpu.fn(
    [d.vec2f],
    d.f32,
)((p) => {
    "use gpu";
    return std.fract(std.sin(std.dot(p, d.vec2f(127.1, 311.7))) * 43758.5453);
});

/** Smooth value noise in [0, 1). */
const valueNoise = tgpu.fn(
    [d.vec2f],
    d.f32,
)((p) => {
    "use gpu";
    const i = std.floor(p);
    const f = std.fract(p);
    const u = f.mul(f).mul(d.vec2f(3).sub(f.mul(2)));
    const a = hash2(i);
    const b = hash2(i.add(d.vec2f(1, 0)));
    const c = hash2(i.add(d.vec2f(0, 1)));
    const e = hash2(i.add(d.vec2f(1, 1)));
    return std.mix(std.mix(a, b, u.x), std.mix(c, e, u.x), u.y);
});

/** Three octaves of value noise, in [0, 1). */
const detail = tgpu.fn(
    [d.vec2f],
    d.f32,
)((p) => {
    "use gpu";
    return (
        valueNoise(p) * 0.5 + valueNoise(p.mul(2.03)) * 0.3 + valueNoise(p.mul(4.11)) * 0.2
    );
});

/** Material parameters for a set of terrain settings: band heights in meters and the sample spacing. */
export function terrainParameters(s: TerrainSettings) {
    return {
        seaLevel: SEA_LEVEL,
        sandTop: SEA_LEVEL + s.beachHeight,
        grassTop: SEA_LEVEL + s.rockLine,
        stoneTop: SEA_LEVEL + s.snowLine,
        blend: 0.6,
        cellSize: s.size / CELLS,
    };
}

export const TERRAIN_DEFAULTS = { ...terrainParameters(DEFAULT_SETTINGS), selectedField: 0 };

export const TerrainMaterial = materialType({
    name: "HeightBandTerrain",
    layout,
    defaults: TERRAIN_DEFAULTS,
    bindings: (world: World) => ({
        heights: world.resource(TerrainTexture).heights!,
        fieldIds: world.resource(TerrainTexture).fieldIds!,
    }),
    vertex: (input) => {
        "use gpu";
        // The grid's uv lands exactly on heightmap texels.
        const texel = d.vec2i(std.round(input.uv.mul(CELLS)));
        const h = heightTexel(texel);
        const hl = heightTexel(texel.sub(d.vec2i(1, 0)));
        const hr = heightTexel(texel.add(d.vec2i(1, 0)));
        const hd = heightTexel(texel.sub(d.vec2i(0, 1)));
        const hu = heightTexel(texel.add(d.vec2i(0, 1)));
        const normal = std.normalize(d.vec3f(hl - hr, input.parameters.cellSize * 2, hd - hu));
        return {
            world: d.vec4f(input.world.x, h, input.world.z, 1),
            worldNormal: normal,
        };
    },
    fragment: (ctx) => {
        "use gpu";
        const p = ctx.parameters;
        const xz = ctx.world.xz;
        const y = ctx.world.y;
        const n = ctx.worldNormal;
        const slope = 1 - n.y;

        // Surface "textures": a base color per band, broken up by multi-scale noise.
        const fine = detail(xz.mul(0.9));
        const coarse = detail(xz.mul(0.08));
        const streak = valueNoise(d.vec2f(xz.x * 0.15, y * 1.7));

        const sand = std.mix(d.vec3f(0.547, 0.428, 0.190), d.vec3f(0.718, 0.595, 0.302), fine);
        const grass = std.mix(
            std.mix(d.vec3f(0.020, 0.087, 0.005), d.vec3f(0.071, 0.148, 0.011), coarse),
            d.vec3f(0.009, 0.047, 0.003),
            fine * 0.6,
        );
        const stone = std.mix(d.vec3f(0.106, 0.093, 0.082), d.vec3f(0.218, 0.199, 0.173), streak * 0.7 + fine * 0.3);
        const snow = std.mix(d.vec3f(0.718, 0.774, 0.852), d.vec3f(0.935, 0.957, 1.000), fine);

        // Jitter band edges so transitions are ragged, not contour lines.
        const jitter = (coarse - 0.5) * 2 + (fine - 0.5) * 0.6;
        const h = y + jitter;
        const b = p.blend;
        // Beaches are thin, so their edge takes less of the jitter.
        const toGrass = std.smoothstep(p.sandTop - b, p.sandTop + b, y + jitter * 0.35);
        const toStone = std.smoothstep(p.grassTop - b * 3, p.grassTop + b * 3, h);
        const toSnow = std.smoothstep(p.stoneTop - b, p.stoneTop + b, h);

        let color = std.mix(sand, grass, toGrass);
        color = std.mix(color, stone, toStone);
        // Steep slopes show bare rock above the beach; snow only settles on gentle slopes.
        const cliff = std.smoothstep(0.42, 0.62, slope) * toGrass;
        color = std.mix(color, stone, cliff);
        const snowCover = toSnow * (1 - std.smoothstep(0.45, 0.65, slope));
        color = std.mix(color, snow, snowCover);
        // Wet sand just above the waterline.
        const wet = 1 - std.smoothstep(p.seaLevel, p.seaLevel + 0.8, y);
        color = color.mul(1 - wet * 0.35);

        // Fields: tilled rows over the ground, and a warm highlight on the selected one.
        const mapSize = p.cellSize * CELLS;
        const texel = d.vec2i(std.round(xz.div(mapSize).add(d.vec2f(0.5)).mul(CELLS)));
        const fieldId = std.textureLoad(layout.$.fieldIds, std.clamp(texel, d.vec2i(0), d.vec2i(CELLS)), 0).r;
        const inField = std.step(0.5, fieldId);
        const selected = inField * (1 - std.step(0.5, std.abs(fieldId - p.selectedField)));
        const rows = std.smoothstep(0.2, 0.8, 0.5 + 0.5 * std.sin(xz.x * 3.1));
        const tilled = std.mix(d.vec3f(0.09, 0.075, 0.035), d.vec3f(0.05, 0.11, 0.015), rows);
        color = std.mix(color, tilled, inField * 0.45 * toGrass * (1 - toStone));
        color = std.mix(color, d.vec3f(0.42, 0.3, 0.05), selected * 0.28);

        return d.vec4f(lit(color, n), 1);
    },
});

export const TerrainMaterialPlugin = MaterialPlugin(TerrainMaterial);
