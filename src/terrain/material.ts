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
        /** 1 where a crop has been harvested; written by the Harvest plugin */
        harvest: null as GPUTexture | null,
        /**
         * signed distance to the nearest road edge (negative on the road), asphalt in r and dirt in g, on a
         * ROAD_CELLS grid over the map; written by the Roads plugin
         */
        roads: null as GPUTexture | null,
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
        harvest: { type: "texture", filterable: false },
        roads: { type: "texture", filterable: false },
    },
);

/** Cells per side of the road distance field: finer than the heightmap, so road edges stay crisp. */
export const ROAD_CELLS = 1024;
/** Distance the road field stores where no road is near, meters. */
export const ROAD_FAR = 8;

/** Road distances (asphalt, dirt) at a ground point, bilinear between texels. */
const roadDistance = tgpu.fn(
    [d.vec2f, d.f32],
    d.vec2f,
)((xz, mapSize) => {
    "use gpu";
    const f = std.clamp(xz.div(mapSize).add(d.vec2f(0.5)).mul(ROAD_CELLS), d.vec2f(0), d.vec2f(ROAD_CELLS - 0.001));
    const i = d.vec2i(std.floor(f));
    const t = std.fract(f);
    const a = std.textureLoad(layout.$.roads, i, 0).xy;
    const b = std.textureLoad(layout.$.roads, std.min(i.add(d.vec2i(1, 0)), d.vec2i(ROAD_CELLS)), 0).xy;
    const c = std.textureLoad(layout.$.roads, std.min(i.add(d.vec2i(0, 1)), d.vec2i(ROAD_CELLS)), 0).xy;
    const e = std.textureLoad(layout.$.roads, std.min(i.add(d.vec2i(1, 1)), d.vec2i(ROAD_CELLS)), 0).xy;
    return std.mix(std.mix(a, b, t.x), std.mix(c, e, t.x), t.y);
});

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
export const hash2 = tgpu.fn(
    [d.vec2f],
    d.f32,
)((p) => {
    "use gpu";
    return std.fract(std.sin(std.dot(p, d.vec2f(127.1, 311.7))) * 43758.5453);
});

/** Smooth value noise in [0, 1). */
export const valueNoise = tgpu.fn(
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
        harvest: world.resource(TerrainTexture).harvest!,
        roads: world.resource(TerrainTexture).roads!,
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

        // Fields: tilled brown soil with lighter furrow ridges, and a warm highlight on the selected one.
        // The id texture holds the field id, negated when the field has a crop.
        const mapSize = p.cellSize * CELLS;
        const texel = d.vec2i(std.round(xz.div(mapSize).add(d.vec2f(0.5)).mul(CELLS)));
        const fieldTexel = std.clamp(texel, d.vec2i(0), d.vec2i(CELLS));
        const rawId = std.textureLoad(layout.$.fieldIds, fieldTexel, 0).r;
        const harvested = std.textureLoad(layout.$.harvest, fieldTexel, 0).r;
        const fieldId = std.abs(rawId);
        const inField = std.step(0.5, fieldId);
        const cropped = inField * (1 - std.step(-0.5, rawId));
        const selected = inField * (1 - std.step(0.5, std.abs(fieldId - p.selectedField)));
        const wave = std.sin(xz.x * 3.1 + (valueNoise(xz.mul(0.05)) - 0.5) * 0.6);
        const ridge = std.smoothstep(-0.1, 0.7, wave);
        const groove = 1 - std.smoothstep(-1, -0.6, wave);
        const clods = detail(xz.mul(2.7));
        const damp = coarse;
        const loam = std.mix(d.vec3f(0.050, 0.028, 0.013), d.vec3f(0.034, 0.020, 0.010), damp);
        const ridgeColor = std.mix(d.vec3f(0.150, 0.098, 0.052), d.vec3f(0.115, 0.075, 0.040), damp);
        let soil = std.mix(loam, ridgeColor, ridge * (0.7 + clods * 0.3));
        soil = soil.mul(1 - groove * 0.35).mul(0.85 + clods * 0.3);
        // Under a crop the ground is shaded and littered with straw, so gaps between stalks stay dark.
        const straw = std.mix(d.vec3f(0.060, 0.042, 0.014), d.vec3f(0.120, 0.085, 0.030), ridge * clods);
        soil = std.mix(soil, straw, cropped);
        // Harvested ground: pale cut stubble with scattered chaff.
        const chaff = detail(xz.mul(6.3));
        const stubble = std.mix(d.vec3f(0.15, 0.12, 0.065), d.vec3f(0.30, 0.25, 0.13), chaff * (0.6 + ridge * 0.4));
        soil = std.mix(soil, stubble, cropped * harvested);
        color = std.mix(color, soil, inField * 0.95 * toGrass * (1 - toStone));
        color = std.mix(color, color.mul(d.vec3f(1.6, 1.35, 0.7)), selected * 0.35);

        // Roads: distances to the nearest asphalt and dirt road edges, negative on the road.
        const road = roadDistance(xz, mapSize);
        const nearest = std.min(road.x, road.y);
        // Worn verge alongside any road.
        const verge = (1 - std.smoothstep(0, 1.4, nearest)) * std.step(0, nearest);
        color = std.mix(color, color.mul(d.vec3f(0.85, 0.8, 0.7)), verge * 0.6);
        // Packed dirt, with darker wheel ruts about 2 m in from the edges of wide roads.
        const dirtOn = 1 - std.smoothstep(-0.15, 0.15, road.y);
        const grit = detail(xz.mul(1.7));
        let dirt = std.mix(d.vec3f(0.135, 0.092, 0.050), d.vec3f(0.200, 0.145, 0.080), grit * 0.7 + coarse * 0.3);
        const rut = std.smoothstep(-2.5, -2.1, road.y) * (1 - std.smoothstep(-1.7, -1.3, road.y));
        dirt = dirt.mul(1 - rut * 0.3);
        color = std.mix(color, dirt, dirtOn);
        // Asphalt: dark, lightly speckled, with a faded line along each edge.
        const asphaltOn = 1 - std.smoothstep(-0.12, 0.12, road.x);
        const speck = detail(xz.mul(4.3));
        let asphalt = std.mix(d.vec3f(0.028, 0.029, 0.031), d.vec3f(0.050, 0.052, 0.055), speck * 0.6 + coarse * 0.4);
        const edgeLine = std.smoothstep(-0.7, -0.6, road.x) * (1 - std.smoothstep(-0.45, -0.35, road.x));
        asphalt = std.mix(asphalt, d.vec3f(0.42, 0.42, 0.40), edgeLine * 0.55);
        color = std.mix(color, asphalt, asphaltOn);

        return d.vec4f(lit(color, n), 1);
    },
});

export const TerrainMaterialPlugin = MaterialPlugin(TerrainMaterial);
