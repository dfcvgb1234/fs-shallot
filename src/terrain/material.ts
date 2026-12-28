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
import { CROP_TYPES, CROPS } from "../fields/crop-types";
import { ATLAS_PAGES, CROP, CROP_DISTANCE, CROP_SLOTS, CUT, FIELD_ID, Ground, LOOKS, PAGE, ROAD_DEEP, ROAD_FAR, STRAW, TABLE, WEED_STEPS } from "./ground";

/** GPU-side copy of the heightmap; written by the Terrain plugin. */
export const TerrainTexture = {
    create: () => ({ heights: null as GPUTexture | null }),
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
        /** the camera, and how far from it crops are drawn as stalks; the ground looks like the crop beyond */
        eyeX: d.f32,
        eyeY: d.f32,
        eyeZ: d.f32,
        cropDistance: d.f32,
        /** the time of year (see ../seasons), each 0 to 1 */
        snow: d.f32,
        dull: d.f32,
        fresh: d.f32,
        /** 1 while colors are laid over the ground, else 0 */
        overlay: d.f32,
    }),
    {
        heights: { type: "texture", filterable: false },
        coverPages: { type: "texture", sampleType: "uint", visibility: ["fragment"] },
        cover: { type: "texture", sampleType: "uint", visibility: ["fragment"] },
        looks: { type: "texture", filterable: false, visibility: ["fragment"] },
        roadPages: { type: "texture", sampleType: "uint", visibility: ["fragment"] },
        roads: { type: "texture", filterable: false, visibility: ["fragment"] },
        areaPages: { type: "texture", sampleType: "uint", visibility: ["fragment"] },
        areas: { type: "texture", filterable: false, visibility: ["fragment"] },
        overlayColors: { type: "texture", filterable: false, visibility: ["fragment"] },
    },
);

/** Where a 1 m cell's texel is in an atlas, from its page's table entry (slot + 1). */
export const atlasTexel = tgpu.fn(
    [d.u32, d.vec2i],
    d.vec2i,
)((entry, cell) => {
    "use gpu";
    const slot = d.i32(entry) - 1;
    const column = slot % ATLAS_PAGES;
    const row = d.i32(std.floor(d.f32(slot) / ATLAS_PAGES));
    const px = d.i32(std.floor(d.f32(cell.x) / PAGE));
    const pz = d.i32(std.floor(d.f32(cell.y) / PAGE));
    return d.vec2i((column - px) * PAGE + cell.x, (row - pz) * PAGE + cell.y);
});

/** The page-table texel of a cell, clamped to the table. */
export const pageOf = tgpu.fn(
    [d.vec2i],
    d.vec2i,
)((cell) => {
    "use gpu";
    return d.vec2i(std.clamp(std.floor(d.vec2f(cell).div(PAGE)), d.vec2f(0), d.vec2f(TABLE - 1)));
});

/** Road distances (asphalt, dirt) stored in a cell. */
const roadCell = tgpu.fn(
    [d.vec2i],
    d.vec2f,
)((cell) => {
    "use gpu";
    const entry = std.textureLoad(layout.$.roadPages, pageOf(cell), 0).r;
    if (entry === d.u32(0)) {
        return d.vec2f(ROAD_FAR);
    }
    return std.textureLoad(layout.$.roads, atlasTexel(entry, cell), 0).xy.mul(ROAD_FAR + ROAD_DEEP).sub(ROAD_DEEP);
});

/** Road distances (asphalt, dirt) at a ground point, bilinear between cell centers. */
const roadDistance = tgpu.fn(
    [d.vec2f, d.f32],
    d.vec2f,
)((xz, mapSize) => {
    "use gpu";
    const f = xz.add(d.vec2f(mapSize * 0.5 - 0.5));
    const i = d.vec2i(std.floor(f));
    const t = std.fract(f);
    const a = roadCell(i);
    const b = roadCell(i.add(d.vec2i(1, 0)));
    const c = roadCell(i.add(d.vec2i(0, 1)));
    const e = roadCell(i.add(d.vec2i(1, 1)));
    return std.mix(std.mix(a, b, t.x), std.mix(c, e, t.x), t.y);
});

/** Distances to the edges of asphalt, gravel, dirt and mown-grass areas stored in a cell. */
const areaCell = tgpu.fn(
    [d.vec2i],
    d.vec4f,
)((cell) => {
    "use gpu";
    const entry = std.textureLoad(layout.$.areaPages, pageOf(cell), 0).r;
    if (entry === d.u32(0)) {
        return d.vec4f(ROAD_FAR);
    }
    return std.textureLoad(layout.$.areas, atlasTexel(entry, cell), 0).mul(ROAD_FAR + ROAD_DEEP).sub(ROAD_DEEP);
});

/** Distances to the edges of the areas at a ground point, bilinear between cell centers. */
const areaDistance = tgpu.fn(
    [d.vec2f, d.f32],
    d.vec4f,
)((xz, mapSize) => {
    "use gpu";
    const f = xz.add(d.vec2f(mapSize * 0.5 - 0.5));
    const i = d.vec2i(std.floor(f));
    const t = std.fract(f);
    const a = areaCell(i);
    const b = areaCell(i.add(d.vec2i(1, 0)));
    const c = areaCell(i.add(d.vec2i(0, 1)));
    const e = areaCell(i.add(d.vec2i(1, 1)));
    return std.mix(std.mix(a, b, t.x), std.mix(c, e, t.x), t.y);
});

/** What covers a cell: in a field, growing a crop, cut (or, with no crop, a seedbed), in the selected field (0 or 1 each). */
const coverCell = tgpu.fn(
    [d.vec2i, d.f32],
    d.vec4f,
)((cell, selected) => {
    "use gpu";
    const entry = std.textureLoad(layout.$.coverPages, pageOf(cell), 0).r;
    if (entry === d.u32(0)) {
        return d.vec4f(0);
    }
    const value = d.f32(std.textureLoad(layout.$.cover, atlasTexel(entry, cell), 0).r);
    // The bits, by arithmetic: CUT, then CROP, then STRAW, then the field's id.
    const cut = std.step(CUT, value);
    const rest = value - cut * CUT;
    const crop = std.step(CROP, rest);
    const strewn = rest - crop * CROP;
    const id = strewn - std.step(STRAW, strewn) * STRAW;
    return d.vec4f(std.step(0.5, id), crop, cut, std.step(0.5, id) * std.step(std.abs(id - selected), 0.5));
});

/** The cover at a ground point, bilinear between cell centers so edges are smooth. */
const coverAt = tgpu.fn(
    [d.vec2f, d.f32, d.f32],
    d.vec4f,
)((xz, mapSize, selected) => {
    "use gpu";
    const f = xz.add(d.vec2f(mapSize * 0.5 - 0.5));
    const i = d.vec2i(std.floor(f));
    const t = std.fract(f);
    const a = coverCell(i, selected);
    const b = coverCell(i.add(d.vec2i(1, 0)), selected);
    const c = coverCell(i.add(d.vec2i(0, 1)), selected);
    const e = coverCell(i.add(d.vec2i(1, 1)), selected);
    return std.mix(std.mix(a, b, t.x), std.mix(c, e, t.x), t.y);
});

/** 1 where a row of straw lies on a cell. */
const strawCell = tgpu.fn(
    [d.vec2i],
    d.f32,
)((cell) => {
    "use gpu";
    const entry = std.textureLoad(layout.$.coverPages, pageOf(cell), 0).r;
    if (entry === d.u32(0)) {
        return 0;
    }
    const bit = std.textureLoad(layout.$.cover, atlasTexel(entry, cell), 0).r & d.u32(STRAW);
    return std.step(0.5, d.f32(bit));
});

/** How much straw lies at a ground point, bilinear like `coverAt`: a row is thickest along its middle. */
const strawAt = tgpu.fn(
    [d.vec2f, d.f32],
    d.f32,
)((xz, mapSize) => {
    "use gpu";
    const f = xz.add(d.vec2f(mapSize * 0.5 - 0.5));
    const i = d.vec2i(std.floor(f));
    const t = std.fract(f);
    const low = std.mix(strawCell(i), strawCell(i.add(d.vec2i(1, 0))), t.x);
    const high = std.mix(strawCell(i.add(d.vec2i(0, 1))), strawCell(i.add(d.vec2i(1, 1))), t.x);
    return std.mix(low, high, t.y);
});

/** Id of the field on a cell, or 0. */
const fieldCell = tgpu.fn(
    [d.vec2i],
    d.i32,
)((cell) => {
    "use gpu";
    const entry = std.textureLoad(layout.$.coverPages, pageOf(cell), 0).r;
    if (entry === d.u32(0)) {
        return 0;
    }
    return d.i32(std.textureLoad(layout.$.cover, atlasTexel(entry, cell), 0).r & d.u32(FIELD_ID));
});

/** What grows on the field around a ground point: the crop's number and how weedy it is, how grown, how ripe and how far gone. */
const lookNear = tgpu.fn(
    [d.vec2f, d.f32],
    d.vec4f,
)((xz, mapSize) => {
    "use gpu";
    const i = d.vec2i(std.floor(xz.add(d.vec2f(mapSize * 0.5 - 0.5))));
    // Any of the four cells `coverAt` blends that is in a field: at its edge some are not.
    const low = std.max(fieldCell(i), fieldCell(i.add(d.vec2i(1, 0))));
    const high = std.max(fieldCell(i.add(d.vec2i(0, 1))), fieldCell(i.add(d.vec2i(1, 1))));
    const id = std.max(low, high);
    const look = std.textureLoad(layout.$.looks, d.vec2i(id % LOOKS, d.i32(std.floor(d.f32(id) / LOOKS))), 0);
    return d.vec4f(std.round(look.x * 255), look.yzw);
});

/** Each ripe crop from afar, by its number. */
const DISTANT = tgpu.const(d.arrayOf(d.vec3f, CROPS.length), CROPS.map((crop) => d.vec3f(...CROP_TYPES[crop].distant)));

/** The number grass has among the crops. */
const GRASS = CROPS.indexOf("grass");

/** Linear base color of the water. */
export const WATER = [0.06, 0.22, 0.34] as const;

const CELLS = RESOLUTION - 1;
/** How far a chunk's skirt hangs, in heightmap cells. */
export const SKIRT_CELLS = 6;

/** Height at an integer texel, clamped to the map. */
const heightTexel = tgpu.fn(
    [d.vec2i],
    d.f32,
)((texel) => {
    "use gpu";
    const c = std.clamp(texel, d.vec2i(0), d.vec2i(CELLS));
    return std.textureLoad(layout.$.heights, c, 0).r;
});

/** Ground height between samples. */
const groundHeight = tgpu.fn(
    [d.vec2f, d.f32],
    d.f32,
)((xz, cellSize) => {
    "use gpu";
    const f = xz.div(cellSize).add(d.vec2f(CELLS / 2));
    const i = d.vec2i(std.floor(f));
    const t = std.fract(f);
    const low = std.mix(heightTexel(i), heightTexel(i.add(d.vec2i(1, 0))), t.x);
    const high = std.mix(heightTexel(i.add(d.vec2i(0, 1))), heightTexel(i.add(d.vec2i(1, 1))), t.x);
    return std.mix(low, high, t.y);
});

/** The color laid over a ground point, blended between samples, and how much of the ground it covers. */
const overlayAt = tgpu.fn(
    [d.vec2f, d.f32],
    d.vec4f,
)((xz, cellSize) => {
    "use gpu";
    const f = std.clamp(xz.div(cellSize).add(d.vec2f(CELLS / 2)), d.vec2f(0), d.vec2f(CELLS - 0.001));
    const i = d.vec2i(std.floor(f));
    const t = std.fract(f);
    const a = std.textureLoad(layout.$.overlayColors, i, 0);
    const b = std.textureLoad(layout.$.overlayColors, i.add(d.vec2i(1, 0)), 0);
    const c = std.textureLoad(layout.$.overlayColors, i.add(d.vec2i(0, 1)), 0);
    const e = std.textureLoad(layout.$.overlayColors, i.add(d.vec2i(1, 1)), 0);
    return std.mix(std.mix(a, b, t.x), std.mix(c, e, t.x), t.y);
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

/** Where weeds come up first, 0, and where last, 1: patches some ten meters across. */
export const weedPatches = tgpu.fn(
    [d.vec2f],
    d.f32,
)((xz) => {
    "use gpu";
    return std.saturate((valueNoise(xz.mul(0.09)) * 0.7 + valueNoise(xz.mul(0.31)) * 0.3) * 1.7 - 0.35);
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

/** Detail finer than from afar can be seen, fading to its mean as `near` goes from 1 to 0, where it isn't worked out at all. */
const closeUp = tgpu.fn(
    [d.vec2f, d.f32],
    d.f32,
)((p, near) => {
    "use gpu";
    if (near <= 0) {
        return 0.5;
    }
    return std.mix(0.5, detail(p), near);
});

/** Material parameters for a set of terrain settings: band heights in meters and the sample spacing. */
export function terrainParameters(s: TerrainSettings) {
    return {
        seaLevel: SEA_LEVEL,
        sandTop: SEA_LEVEL + s.beachHeight,
        grassTop: SEA_LEVEL + s.rockLine,
        stoneTop: SEA_LEVEL + s.snowLine,
        blend: 1,
        cellSize: s.size / CELLS,
    };
}

export const TERRAIN_DEFAULTS = {
    ...terrainParameters(DEFAULT_SETTINGS),
    selectedField: 0,
    eyeX: 0,
    eyeY: 0,
    eyeZ: 0,
    cropDistance: CROP_DISTANCE,
    snow: 0,
    dull: 0,
    fresh: 0,
    overlay: 0,
};

export const TerrainMaterial = materialType({
    name: "HeightBandTerrain",
    layout,
    defaults: TERRAIN_DEFAULTS,
    bindings: (world: World) => {
        const { cover, looks, roads, areas, overlay } = world.resource(Ground);
        return {
            heights: world.resource(TerrainTexture).heights!,
            coverPages: cover.table!,
            cover: cover.atlas!,
            looks: looks.texture!,
            roadPages: roads.table!,
            roads: roads.atlas!,
            areaPages: areas.table!,
            areas: areas.atlas!,
            overlayColors: overlay.texture!,
        };
    },
    vertex: (input) => {
        "use gpu";
        // A chunk's vertices land exactly on heightmap samples (see chunkGrid).
        const cell = input.parameters.cellSize;
        const texel = d.vec2i(std.round(input.world.xz.div(cell).add(d.vec2f(CELLS / 2))));
        const h = heightTexel(texel);
        const hl = heightTexel(texel.sub(d.vec2i(1, 0)));
        const hr = heightTexel(texel.add(d.vec2i(1, 0)));
        const hd = heightTexel(texel.sub(d.vec2i(0, 1)));
        const hu = heightTexel(texel.add(d.vec2i(0, 1)));
        const normal = std.normalize(d.vec3f(hl - hr, cell * 2, hd - hu));
        const skirt = std.step(input.localPos.y, -0.5) * cell * SKIRT_CELLS;
        return {
            world: d.vec4f(input.world.x, h - skirt, input.world.z, 1),
            worldNormal: normal,
        };
    },
    fragment: (ctx) => {
        "use gpu";
        const p = ctx.parameters;
        const xz = ctx.world.xz;
        // The true ground height: distant chunks are too coarse to show a river, so what the ground looks like
        // comes from the heightmap itself.
        const y = groundHeight(xz, p.cellSize);
        const n = ctx.worldNormal;
        const slope = 1 - n.y;

        // Meters of ground under a pixel. Patterns fade to their mean before they are finer than that.
        const pixel = std.max(std.length(std.fwidth(xz)), 0.001);
        const near = 1 - std.smoothstep(0.3, 1.6, pixel);

        // Surface "textures": a base color per band, broken up by multi-scale noise.
        const fine = closeUp(xz.mul(0.9), near);
        // Patches tens and hundreds of meters across, so open country doesn't look like one lawn from above.
        const broad = detail(xz.mul(0.006));
        const coarse = detail(xz.mul(0.08));
        const streak = valueNoise(d.vec2f(xz.x * 0.15, y * 1.7));

        const sand = std.mix(d.vec3f(0.547, 0.428, 0.190), d.vec3f(0.718, 0.595, 0.302), fine);
        const meadow = std.mix(
            std.mix(d.vec3f(0.020, 0.087, 0.005), d.vec3f(0.071, 0.148, 0.011), coarse),
            d.vec3f(0.009, 0.047, 0.003),
            fine * 0.6,
        ).mul(d.vec3f(0.75 + broad * 0.6, 0.8 + broad * 0.4, 0.8 + broad * 0.3));
        // Lighter with the new growth of spring; pale and brownish over winter.
        const spring = meadow.mul(d.vec3f(1.25, 1.35, 1.1));
        const faded = std.mix(d.vec3f(0.052, 0.050, 0.018), d.vec3f(0.125, 0.105, 0.045), coarse * 0.6 + fine * 0.4);
        const grass = std.mix(std.mix(meadow, spring, p.fresh), faded, p.dull * 0.75);
        const stone = std.mix(d.vec3f(0.106, 0.093, 0.082), d.vec3f(0.218, 0.199, 0.173), streak * 0.7 + fine * 0.3);
        const snow = std.mix(d.vec3f(0.718, 0.774, 0.852), d.vec3f(0.935, 0.957, 1.000), fine);

        // Jitter band edges so transitions are ragged, not contour lines.
        const jitter = (coarse - 0.5) * 2 + (fine - 0.5) * 0.6;
        // Rock and snow lines wander by a good part of their height.
        const h = y + jitter + (broad - 0.5) * p.grassTop * 0.6 + (coarse - 0.5) * p.grassTop * 0.12;
        const b = p.blend;
        // Beaches are thin, so their edge takes less of the jitter.
        const toGrass = std.smoothstep(p.sandTop - b, p.sandTop + b, y + jitter * 0.6);
        const toStone = std.smoothstep(p.grassTop * 0.9, p.grassTop * 1.1, h);
        const toSnow = std.smoothstep(p.stoneTop * 0.97, p.stoneTop * 1.03, h);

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

        // Surfaced areas: yards, gravel, bare dirt and mown grass. Where two meet, each covers half.
        const mapSize = p.cellSize * CELLS;
        // No softer than the stored distances reach, or bare ground would count as partly inside from far away.
        const areaSoft = std.clamp(pixel * 0.6, 0.15, ROAD_DEEP);
        const areaAt = areaDistance(xz, mapSize);
        const areaOn = d.vec4f(1).sub(std.smoothstep(d.vec4f(-areaSoft), d.vec4f(areaSoft), areaAt));
        const areaSum = areaOn.x + areaOn.y + areaOn.z + areaOn.w;
        // Each surface is only worked out where it is: patterns are most of what a pixel costs.
        if (areaSum > 0) {
            const chips = closeUp(xz.mul(4.3), near);
            const wear = detail(xz.mul(0.35));
            // Asphalt: dark, with paler worn patches.
            const tarmac = std.mix(d.vec3f(0.030, 0.031, 0.033), d.vec3f(0.062, 0.063, 0.065), chips * 0.5 + wear * 0.5);
            // Gravel: gray stones of many shades, with gaps between them.
            const stones = std.mix(0.5, valueNoise(xz.mul(7.3)) * 0.6 + valueNoise(xz.mul(13.1)) * 0.4, near);
            const gravel = std.mix(d.vec3f(0.105, 0.098, 0.088), d.vec3f(0.345, 0.325, 0.290), stones * 0.75 + wear * 0.25);
            // Dirt: packed, with darker damp patches.
            const earth = std.mix(d.vec3f(0.098, 0.064, 0.034), d.vec3f(0.200, 0.142, 0.080), chips * 0.45 + wear * 0.55);
            // Mown grass: even and a little lighter than the meadow.
            const lawn = std.mix(d.vec3f(0.030, 0.088, 0.009), d.vec3f(0.066, 0.142, 0.016), chips * 0.5 + wear * 0.3 + broad * 0.2);
            const surface = tarmac
                .mul(areaOn.x)
                .add(gravel.mul(areaOn.y))
                .add(earth.mul(areaOn.z))
                .add(lawn.mul(areaOn.w))
                .div(std.max(areaSum, 0.001));
            color = std.mix(color, surface, std.min(areaSum, 1) * std.smoothstep(p.seaLevel, p.seaLevel + 0.3, y));
        }

        // Fields: tilled brown soil with lighter furrow ridges, and a warm highlight on the selected one.
        const cover = coverAt(xz, mapSize, p.selectedField);
        const inField = std.smoothstep(0.35, 0.65, cover.x);
        const cropped = std.smoothstep(0.35, 0.65, cover.y);
        const harvested = std.smoothstep(0.35, 0.65, cover.z);
        const selected = cover.w;
        let ridge = d.f32(0);
        if (inField > 0) {
            // Furrows are 2 m apart; from further off only their mean shade is left.
            const furrows = 1 - std.smoothstep(0.35, 1.1, pixel);
            const wave = std.sin(xz.x * 3.1 + (valueNoise(xz.mul(0.05)) - 0.5) * 0.6);
            ridge = std.mix(0.5, std.smoothstep(-0.1, 0.7, wave), furrows);
            const groove = std.mix(0.25, 1 - std.smoothstep(-1, -0.6, wave), furrows);
            const clods = closeUp(xz.mul(2.7), near);
            const damp = coarse;
            const loam = std.mix(d.vec3f(0.050, 0.028, 0.013), d.vec3f(0.034, 0.020, 0.010), damp);
            const ridgeColor = std.mix(d.vec3f(0.150, 0.098, 0.052), d.vec3f(0.115, 0.075, 0.040), damp);
            let soil = std.mix(loam, ridgeColor, ridge * (0.7 + clods * 0.3));
            soil = soil.mul(1 - groove * 0.35).mul(0.85 + clods * 0.3);
            // A seedbed is crumbled and leveled: paler and even, with the faint lines of its many tines.
            const tines = std.mix(0.5, std.smoothstep(-0.6, 0.6, std.sin(xz.x * 20.9)), 1 - std.smoothstep(0.04, 0.16, pixel));
            const crumbs = closeUp(xz.mul(7.1), near);
            const seedbed = std.mix(d.vec3f(0.082, 0.053, 0.029), d.vec3f(0.128, 0.086, 0.048), crumbs * 0.6 + tines * 0.25 + (1 - damp) * 0.15);
            soil = std.mix(soil, seedbed, harvested * (1 - cropped));
            const look = lookNear(xz, mapSize);
            const weediness = std.floor(look.x / CROP_SLOTS);
            const crop = look.x - weediness * CROP_SLOTS;
            const grassy = std.step(GRASS - 0.5, crop) * cropped;
            // Freshly drilled ground is dark, its furrows leveled to fine rows; then the plants close over it.
            const rows = std.mix(0.5, std.smoothstep(-0.4, 0.4, std.sin(xz.x * 15.7)), 1 - std.smoothstep(0.05, 0.2, pixel));
            const drilled = std.mix(d.vec3f(0.040, 0.024, 0.012), d.vec3f(0.068, 0.043, 0.023), rows * 0.6 + clods * 0.4);
            soil = std.mix(soil, drilled, 0.85 * cropped * (1 - harvested) * (1 - std.smoothstep(0, 0.1, look.y)));
            // Grass covers the ground however short it is.
            const closed = cropped * std.smoothstep(0.01, std.mix(0.3, 0.12, grassy), look.y);
            const leaves = std.mix(d.vec3f(0.028, 0.075, 0.010), d.vec3f(0.050, 0.120, 0.016), ridge * clods);
            // Grass is an even green, with no furrows to be seen under it.
            const turf = std.mix(d.vec3f(0.048, 0.112, 0.018), d.vec3f(0.078, 0.158, 0.030), clods * 0.6 + (1 - damp) * 0.4);
            soil = std.mix(soil, std.mix(leaves, turf, grassy), closed * (1 - harvested) * std.mix(0.75, 0.95, grassy));
            // Under a tall crop the ground is shaded and littered with straw, so gaps between stalks stay dark.
            const straw = std.mix(d.vec3f(0.060, 0.042, 0.014), d.vec3f(0.120, 0.085, 0.030), ridge * clods);
            soil = std.mix(soil, straw, cropped * std.max(look.z, harvested));
            // Harvested ground: pale cut stubble with scattered chaff.
            const chaff = closeUp(xz.mul(6.3), near);
            const stubble = std.mix(d.vec3f(0.15, 0.12, 0.065), d.vec3f(0.30, 0.25, 0.13), chaff * (0.6 + ridge * 0.4));
            // Under cut grass it is a pale green.
            const sward = std.mix(d.vec3f(0.085, 0.140, 0.032), d.vec3f(0.150, 0.200, 0.062), chaff * (0.6 + ridge * 0.4));
            soil = std.mix(soil, std.mix(stubble, sward, grassy), cropped * harvested);
            // Straw in rows behind the combine, or hay behind the mower, which the grass grows on under: a loose golden heap, lit on the side to the sun and shaded on the other.
            if (cover.y * std.max(cover.z, grassy) > 0) {
                const ragged = (closeUp(xz.mul(1.9), near) - 0.5) * 0.5;
                const heap = strawAt(xz, mapSize);
                const sunward = strawAt(xz.add(d.vec2f(0.45, 0.33)), mapSize);
                const stalks = closeUp(xz.mul(9.7), near);
                const lit = std.clamp(0.78 + (heap - sunward) * 0.7, 0.35, 1.25);
                const golds = std.mix(d.vec3f(0.36, 0.23, 0.065), d.vec3f(0.68, 0.49, 0.19), stalks);
                const hays = std.mix(d.vec3f(0.17, 0.18, 0.055), d.vec3f(0.40, 0.38, 0.15), stalks);
                const straws = std.mix(golds, hays, grassy).mul(lit);
                soil = std.mix(soil, straws, std.smoothstep(0.35, 0.6, heap + ragged) * std.smoothstep(0.1, 0.3, heap));
            }
            // Too far off for stalks: the ground takes on the color of the standing crop.
            const away = std.distance(ctx.world, d.vec3f(p.eyeX, p.eyeY, p.eyeZ));
            // Tufts get sparser on the way there, so the ground between them starts to turn earlier.
            const sparse = 0.65 * std.smoothstep(p.cropDistance * 0.15, p.cropDistance * 0.45, away);
            const distant = std.max(sparse, std.smoothstep(p.cropDistance * 0.6, p.cropDistance * 0.9, away));
            const golden = DISTANT.$[d.i32(crop)].mul(0.885 + 0.23 * (coarse * 0.6 + fine * 0.4));
            const green = std.mix(d.vec3f(0.052, 0.140, 0.018), d.vec3f(0.078, 0.185, 0.026), coarse * 0.6 + fine * 0.4);
            // The same patches as its tufts have, yellow once the weeds flower.
            const patch = weedPatches(xz);
            const weedy = std.smoothstep(patch * 0.62, patch * 0.62 + 0.38, (weediness / WEED_STEPS) * 0.95) * std.step(0.5, weediness);
            const wild = std.mix(d.vec3f(0.050, 0.110, 0.022), d.vec3f(0.120, 0.150, 0.025), std.smoothstep(0.55, 1, look.y));
            const grain = std.mix(std.mix(green, golden, look.z), wild, weedy * 0.8);
            const standing = std.mix(grain, d.vec3f(0.100, 0.080, 0.055), look.w * 0.85);
            soil = std.mix(soil, standing, closed * (1 - harvested) * distant);
            color = std.mix(color, soil, inField * 0.95 * toGrass * (1 - toStone));
        }

        // Roads: distances to the nearest asphalt and dirt road edges, negative on the road.
        // Edges are at least about a pixel soft.
        const soft = std.max(0.15, pixel * 0.6);
        const road = roadDistance(xz, mapSize);
        const nearest = std.min(road.x, road.y);
        let dirtOn = d.f32(0);
        let asphaltOn = d.f32(0);
        let rut = d.f32(0);
        if (nearest < std.max(1.4, soft)) {
            // Worn verge alongside any road.
            const verge = (1 - std.smoothstep(0, 1.4, nearest)) * std.step(0, nearest);
            color = std.mix(color, color.mul(d.vec3f(0.85, 0.8, 0.7)), verge * 0.6);
            // Packed dirt, with darker wheel ruts about 2 m in from the edges of wide roads.
            dirtOn = 1 - std.smoothstep(-soft, soft, road.y);
            const grit = closeUp(xz.mul(1.7), near);
            let dirt = std.mix(d.vec3f(0.135, 0.092, 0.050), d.vec3f(0.200, 0.145, 0.080), grit * 0.7 + coarse * 0.3);
            rut = std.smoothstep(-2.5, -2.1, road.y) * (1 - std.smoothstep(-1.7, -1.3, road.y));
            dirt = dirt.mul(1 - rut * 0.3 * near);
            color = std.mix(color, dirt, dirtOn);
            // Asphalt: dark, lightly speckled, with a faded line along each edge.
            asphaltOn = 1 - std.smoothstep(-soft, soft, road.x);
            const speck = closeUp(xz.mul(4.3), near);
            let asphalt = std.mix(d.vec3f(0.028, 0.029, 0.031), d.vec3f(0.050, 0.052, 0.055), speck * 0.6 + coarse * 0.4);
            const edgeLine = std.smoothstep(-0.7, -0.6, road.x) * (1 - std.smoothstep(-0.45, -0.35, road.x));
            asphalt = std.mix(asphalt, d.vec3f(0.42, 0.42, 0.40), edgeLine * 0.55 * near);
            color = std.mix(color, asphalt, asphaltOn);
        }

        // Winter: snow comes and goes in patches, lies thinner where there is traffic, and slides off steep slopes.
        if (p.snow > 0) {
            const patches = std.saturate(coarse * 0.55 + fine * 0.3 + broad * 0.15);
            const lies = std.smoothstep(patches, patches + 0.25, p.snow * 1.25) * (1 - std.smoothstep(0.45, 0.65, slope));
            const hard = std.max(std.max(dirtOn, asphaltOn), std.min(areaOn.x + areaOn.y + areaOn.z, 1));
            // Tracks and lumps show through on hard ground, and the furrows on a field.
            let wear = d.f32(0);
            if (hard > 0) {
                wear = detail(xz.mul(0.35));
            }
            const thin = hard * (0.45 + 0.3 * std.max(rut * dirtOn, wear)) + inField * (1 - hard) * 0.35 * (1 - ridge);
            const ashore = std.smoothstep(p.seaLevel + 0.1, p.seaLevel + 0.7, y);
            color = std.mix(color, snow.mul(0.9 + 0.1 * coarse), lies * (1 - thin) * ashore);
        }
        color = std.mix(color, color.mul(d.vec3f(1.6, 1.35, 0.7)), selected * 0.35 * (1 - std.max(dirtOn, asphaltOn)));

        // What the player has the map show, with some of the ground left to see through it.
        if (p.overlay > 0) {
            const laid = overlayAt(xz, p.cellSize);
            const on = std.smoothstep(0.35, 0.65, laid.w);
            // Snow would wash the colors out, and they have to look like their key in any season.
            const under = std.mix(color, std.min(color, d.vec3f(0.06)), on);
            // Daylight brightens what it falls on; this much darker, the colors come out about as in the key.
            color = std.mix(under, laid.xyz.div(std.max(laid.w, 0.001)).mul(0.75), on * 0.88);
        }

        // Water a coarse chunk rises out of: paint it on, facing up like the water's surface.
        const flooded = std.step(y, p.seaLevel - 0.05) * std.step(p.seaLevel, ctx.world.y);
        color = std.mix(color, d.vec3f(WATER[0], WATER[1], WATER[2]), flooded);
        const normal = std.normalize(std.mix(n, d.vec3f(0, 1, 0), flooded));

        return d.vec4f(lit(color, normal), 1);
    },
});

export const TerrainMaterialPlugin = MaterialPlugin(TerrainMaterial);
