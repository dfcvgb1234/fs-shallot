import type { World } from "@dylanebert/shallot";
import { lit, MaterialPlugin, materialLayout, materialType } from "@dylanebert/shallot/standard/rendering";
import tgpu from "typegpu";
import * as d from "typegpu/data";
import * as std from "typegpu/std";
import { RESOLUTION } from "../terrain/generate";
import { FIELD_ID, Ground, ROAD_DEEP, ROAD_FAR } from "../terrain/ground";
import { atlasTexel, hash2, pageOf, TerrainTexture, valueNoise } from "../terrain/material";

const CELLS = RESOLUTION - 1;

/** Grass thins out from this distance to the camera, in meters, and is gone at GRASS_FAR. */
export const GRASS_NEAR = 45;
export const GRASS_FADE = 130;
export const GRASS_FAR = 175;

/** Share of tufts drawn at a distance from the camera. The shader and the choice of patch mesh share it. */
export function grassShare(distance: number): number {
    return Math.min(1, (GRASS_NEAR / Math.max(distance, 1)) ** 1.5);
}

/** Side of the cleared texture, in 1 m cells: enough for all the grass around the camera. */
export const CLEARED_SIZE = 256;
/** 1 where a building keeps grass away, in a window around the camera; written by the Vegetation plugin. */
export const ClearedTexture = { create: () => ({ texture: null as GPUTexture | null }) };

/** The time of year, see ../seasons. */
const SEASON = { snow: 0, autumn: 0, bare: 0, dull: 0, fresh: 0 };
export const PLANT_DEFAULTS = { time: 0, eye: d.vec3f(0, 1e4, 0), ...SEASON };
export const GRASS_DEFAULTS = { time: 0, eye: d.vec3f(0), mapSize: 4096, low: 2.5, high: 110, density: 0.7, clearedX: 0, clearedZ: 0, snow: 0, dull: 0, fresh: 0 };

/**
 * Trees and bushes: vertex colors, a tint per plant, and wind. uv.y is how far a vertex sways, 0 to 1; uv.x is 1 on
 * leaves that turn in autumn and fall.
 */
export const PlantMaterial = materialType({
    name: "Plant",
    layout: materialLayout(
        d.struct({ time: d.f32, eye: d.vec3f, snow: d.f32, autumn: d.f32, bare: d.f32, dull: d.f32, fresh: d.f32 }),
        {},
    ),
    defaults: PLANT_DEFAULTS,
    fragmentInputs: { color: true },
    varyings: { tint: d.f32, leaf: d.f32, at: d.vec3f },
    vertex: (input) => {
        "use gpu";
        const root = input.xform.pos;
        const time = input.parameters.time;
        const sway = input.uv.y * input.xform.scale.y;
        const phase = std.dot(root.xz, d.vec2f(0.21, 0.13)) - time * 1.1;
        const bend = sway * (0.1 + 0.09 * std.sin(phase) + 0.03 * std.sin(time * 2.7 + root.x * 1.7 + input.world.y));
        // A plant right at the camera would fill the view: sink it out of the way.
        const near = std.smoothstep(4, 9, std.distance(input.parameters.eye, root.add(d.vec3f(0, 3, 0))));
        const world = std.mix(root, input.world.xyz.add(d.vec3f(bend * 0.8, 0, bend * 0.6)), near);
        return {
            world: d.vec4f(world, 1),
            worldNormal: input.worldNormal,
            tint: hash2(std.floor(root.xz.mul(7))),
            leaf: input.uv.x,
            at: input.localPos,
        };
    },
    fragment: (ctx) => {
        "use gpu";
        const tint = std.mix(d.vec3f(0.78, 0.86, 0.8), d.vec3f(1.3, 1.12, 0.95), ctx.tint);
        const p = ctx.parameters;
        // Bare crowns are open: only twigs are left of them.
        const fallen = ctx.leaf * std.saturate(p.bare * 1.6 - std.fract(ctx.tint * 7.3) * 0.6);
        const twig = std.floor(ctx.at.mul(d.vec3f(9, 2.6, 9)));
        if (hash2(d.vec2f(twig.x + twig.y * 7.1, twig.z - twig.y * 3.7)) < fallen * 0.62) {
            std.discard();
        }
        let color = ctx.color.xyz.mul(tint);
        // Every plant turns at its own time and to its own shade, keeping its lights and darks.
        const light = 0.45 + 5 * std.dot(ctx.color.xyz, d.vec3f(0.3, 0.6, 0.1));
        const own = std.fract(ctx.tint * 7.3);
        const turned = std.mix(d.vec3f(0.330, 0.215, 0.018), d.vec3f(0.290, 0.075, 0.012), own).mul(light);
        const twigs = d.vec3f(0.095, 0.060, 0.036).mul(0.5 + light * 0.5);
        color = std.mix(color, color.mul(d.vec3f(1.5, 1.45, 1.1)), ctx.leaf * p.fresh);
        color = std.mix(color, turned, ctx.leaf * std.saturate(p.autumn * 1.6 - ctx.tint * 0.6));
        color = std.mix(color, twigs, fallen);
        // Snow on what faces up, less of it on bare twigs.
        const up = std.smoothstep(0.2, 0.75, ctx.worldNormal.y + (ctx.tint - 0.5) * 0.2);
        color = std.mix(color, d.vec3f(0.78, 0.82, 0.89), up * p.snow * (0.85 - 0.4 * ctx.leaf));
        return d.vec4f(lit(color, ctx.worldNormal), 1);
    },
});

const layout = materialLayout(
    d.struct({
        time: d.f32,
        /** camera position */
        eye: d.vec3f,
        /** side of the map, meters */
        mapSize: d.f32,
        /** heights grass grows between */
        low: d.f32,
        high: d.f32,
        /** 0 to 1 */
        density: d.f32,
        /** low corner of the cleared texture, meters */
        clearedX: d.f32,
        clearedZ: d.f32,
        /** the time of year */
        snow: d.f32,
        dull: d.f32,
        fresh: d.f32,
    }),
    {
        heights: { type: "texture", filterable: false, visibility: ["vertex"] },
        coverPages: { type: "texture", sampleType: "uint", visibility: ["vertex"] },
        cover: { type: "texture", sampleType: "uint", visibility: ["vertex"] },
        roadPages: { type: "texture", sampleType: "uint", visibility: ["vertex"] },
        roads: { type: "texture", filterable: false, visibility: ["vertex"] },
        areaPages: { type: "texture", sampleType: "uint", visibility: ["vertex"] },
        areas: { type: "texture", filterable: false, visibility: ["vertex"] },
        cleared: { type: "texture", filterable: false, visibility: ["vertex"] },
    },
);

const heightTexel = tgpu.fn(
    [d.vec2i],
    d.f32,
)((texel) => {
    "use gpu";
    return std.textureLoad(layout.$.heights, std.clamp(texel, d.vec2i(0), d.vec2i(CELLS)), 0).r;
});

/** 1 where a cell is in no field or surfaced area, down to 0 at a road's edge. */
const openGround = tgpu.fn(
    [d.vec2i],
    d.f32,
)((cell) => {
    "use gpu";
    const page = pageOf(cell);
    let open = d.f32(1);
    const entry = std.textureLoad(layout.$.coverPages, page, 0).r;
    if (entry !== d.u32(0)) {
        const id = std.textureLoad(layout.$.cover, atlasTexel(entry, cell), 0).r & d.u32(FIELD_ID);
        if (id !== d.u32(0)) {
            open = 0;
        }
    }
    const roadEntry = std.textureLoad(layout.$.roadPages, page, 0).r;
    if (roadEntry !== d.u32(0)) {
        const road = std.textureLoad(layout.$.roads, atlasTexel(roadEntry, cell), 0);
        open = open * std.smoothstep(0.4, 1.5, std.min(road.x, road.y) * (ROAD_FAR + ROAD_DEEP) - ROAD_DEEP);
    }
    const areaEntry = std.textureLoad(layout.$.areaPages, page, 0).r;
    if (areaEntry !== d.u32(0)) {
        const area = std.textureLoad(layout.$.areas, atlasTexel(areaEntry, cell), 0);
        const nearest = std.min(std.min(area.x, area.y), std.min(area.z, area.w));
        open = open * std.smoothstep(0.1, 0.9, nearest * (ROAD_FAR + ROAD_DEEP) - ROAD_DEEP);
    }
    return open;
});

/**
 * Grass on the patches built by `grassPatch`. Each blade finds its own ground in the terrain's textures, so
 * it follows terrain edits as they happen, and shrinks to nothing in fields, on roads and surfaced areas, under buildings, on
 * sand, rock and steep banks, and far from the camera.
 */
export const GrassMaterial = materialType({
    name: "Grass",
    layout,
    defaults: GRASS_DEFAULTS,
    bindings: (world: World) => {
        const { cover, roads, areas } = world.resource(Ground);
        return {
            heights: world.resource(TerrainTexture).heights!,
            coverPages: cover.table!,
            cover: cover.atlas!,
            roadPages: roads.table!,
            roads: roads.atlas!,
            areaPages: areas.table!,
            areas: areas.atlas!,
            cleared: world.resource(ClearedTexture).texture!,
        };
    },
    // Depth of field would have every blade drawn twice; it takes the ground a blade stands on for its distance instead.
    // Patches cast no shadows, so there is nothing to draw for those either.
    depthPass: { prepass: false, shadows: false },
    varyings: { shade: d.vec3f },
    vertex: (input) => {
        "use gpu";
        const p = input.parameters;
        const rank = input.localPos.y;
        const across = input.uv.x;
        const t = input.uv.y;
        const root = d.vec2f(input.world.xz);

        // The ground here.
        const unit = root.div(p.mapSize).add(d.vec2f(0.5));
        const f = unit.mul(CELLS);
        const i = d.vec2i(std.floor(f));
        const w = std.fract(f);
        const a = heightTexel(i);
        const b = heightTexel(i.add(d.vec2i(1, 0)));
        const c = heightTexel(i.add(d.vec2i(0, 1)));
        const e = heightTexel(i.add(d.vec2i(1, 1)));
        // Over the same triangles as the terrain mesh.
        const lower = a + (b - a) * w.x + (c - a) * w.y;
        const upper = e + (c - e) * (1 - w.x) + (b - e) * (1 - w.y);
        const ground = std.select(upper, lower, w.x + w.y <= 1);
        const cell = p.mapSize / CELLS;
        const normal = std.normalize(d.vec3f((a + c - b - e) / 2, cell, (a + b - c - e) / 2));

        // How well grass grows here, 0 to 1.
        const inside = std.step(0, std.min(unit.x, unit.y)) * std.step(std.max(unit.x, unit.y), 1);
        const open = openGround(d.vec2i(std.floor(root.add(d.vec2f(p.mapSize * 0.5)))));
        const window = d.vec2i(std.floor(root.sub(d.vec2f(p.clearedX, p.clearedZ))));
        const cleared = std.textureLoad(layout.$.cleared, std.clamp(window, d.vec2i(0), d.vec2i(CLEARED_SIZE - 1)), 0).r;
        const band = std.smoothstep(p.low, p.low + 0.8, ground) * (1 - std.smoothstep(p.high - 2, p.high, ground));
        const gentle = std.smoothstep(0.68, 0.82, normal.y);
        const suits = inside * open * (1 - cleared) * band * gentle;

        // Meadows: long and thick in places, short and sparse in others.
        const meadow = valueNoise(root.mul(0.07)) * 0.65 + valueNoise(root.mul(0.31)) * 0.35;
        const eyeDistance = std.distance(p.eye, d.vec3f(root.x, ground, root.y));
        const share = std.min(1, std.pow(GRASS_NEAR / std.max(eyeDistance, 1), 1.5));
        const thick = std.saturate(p.density * (0.35 + 1.3 * meadow));
        // Tufts past the cut-off shrink over a short range rather than popping.
        const kept = std.saturate((thick * share - rank) * 12 + 0.02 * std.step(rank, thick * share));
        const fade = 1 - std.smoothstep(GRASS_FADE, GRASS_FAR, eyeDistance);
        const size = suits * kept * fade;

        // The blade: a triangle leaning its own way, wider far off so it stays about a pixel across.
        const h1 = hash2(root.mul(3.7));
        const h2 = hash2(root.mul(5.3).add(d.vec2f(11.7, 3.1)));
        const angle = h1 * 6.2832;
        const height = (0.28 + 0.42 * h2) * (0.6 + 0.8 * meadow) * size * (1 - 0.3 * p.dull) * (1 - 0.7 * p.snow);
        const halfWidth = 0.028 * (1 + eyeDistance / 28) * std.sqrt(size) * std.step(0.02, size);
        const side = d.vec2f(std.cos(angle), std.sin(angle));
        const lean = d.vec2f(-side.y, side.x).mul(0.45 * height * (h2 - 0.2));
        const phase = std.dot(root, d.vec2f(0.21, 0.13)) - p.time * 1.4;
        const gust = 0.5 + 0.5 * std.sin(phase) * std.sin(phase * 0.37 + 1.3);
        const wind = d.vec2f(0.8, 0.6).mul(height * (0.35 * gust + 0.08 * std.sin(p.time * 4.3 + root.x * 3.1)));
        const xz = root.add(side.mul(across * halfWidth)).add(lean.add(wind).mul(t));

        // Roots the color of the ground, tips lighter, drier where the grass is long.
        const base = std.mix(d.vec3f(0.018, 0.070, 0.005), d.vec3f(0.045, 0.110, 0.009), meadow);
        const tip = std.mix(d.vec3f(0.070, 0.170, 0.016), d.vec3f(0.185, 0.230, 0.045), meadow * h1);
        const grown = std.mix(base, tip, t);
        const lively = std.mix(grown, grown.mul(d.vec3f(1.2, 1.3, 1.05)), p.fresh);
        const pale = std.mix(d.vec3f(0.060, 0.056, 0.022), d.vec3f(0.215, 0.180, 0.085), t * (0.5 + 0.5 * h1));
        return {
            world: d.vec4f(xz.x, ground - 0.04 + height * t, xz.y, 1),
            worldNormal: normal,
            shade: std.mix(std.mix(lively, pale, p.dull * 0.75), d.vec3f(0.62, 0.66, 0.72), std.smoothstep(0.55, 1, p.snow) * 0.65),
        };
    },
    fragment: (ctx) => {
        "use gpu";
        return d.vec4f(lit(ctx.shade, ctx.worldNormal), 1);
    },
});

export const PlantMaterialPlugin = MaterialPlugin(PlantMaterial);
export const GrassMaterialPlugin = MaterialPlugin(GrassMaterial);
