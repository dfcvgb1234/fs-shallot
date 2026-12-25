import type { World } from "@dylanebert/shallot";
import { lit, MaterialPlugin, materialLayout, materialType } from "@dylanebert/shallot/standard/rendering";
import tgpu from "typegpu";
import * as d from "typegpu/data";
import * as std from "typegpu/std";
import { RESOLUTION } from "../terrain/generate";
import { hash2, ROAD_CELLS, TerrainTexture, valueNoise } from "../terrain/material";

const CELLS = RESOLUTION - 1;

/** Grass thins out from this distance to the camera, in meters, and is gone at GRASS_FAR. */
export const GRASS_NEAR = 45;
export const GRASS_FADE = 130;
export const GRASS_FAR = 175;

/** Share of tufts drawn at a distance from the camera. The shader and the choice of patch mesh share it. */
export function grassShare(distance: number): number {
    return Math.min(1, (GRASS_NEAR / Math.max(distance, 1)) ** 1.5);
}

/** 1 where a building keeps grass away, per heightmap sample; written by the Vegetation plugin. */
export const ClearedTexture = { create: () => ({ texture: null as GPUTexture | null }) };

export const PLANT_DEFAULTS = { time: 0, eye: d.vec3f(0, 1e4, 0) };
export const GRASS_DEFAULTS = { time: 0, eye: d.vec3f(0), mapSize: 256, low: 1.2, high: 16, density: 0.7 };

/** Trees and bushes: vertex colors, a tint per plant, and wind. uv.y is how far a vertex sways, 0 to 1. */
export const PlantMaterial = materialType({
    name: "Plant",
    layout: materialLayout(d.struct({ time: d.f32, eye: d.vec3f }), {}),
    defaults: PLANT_DEFAULTS,
    fragmentInputs: { color: true },
    varyings: { tint: d.f32 },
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
        };
    },
    fragment: (ctx) => {
        "use gpu";
        const tint = std.mix(d.vec3f(0.78, 0.86, 0.8), d.vec3f(1.3, 1.12, 0.95), ctx.tint);
        return d.vec4f(lit(ctx.color.xyz.mul(tint), ctx.worldNormal), 1);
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
    }),
    {
        heights: { type: "texture", filterable: false, visibility: ["vertex"] },
        fieldIds: { type: "texture", filterable: false, visibility: ["vertex"] },
        roads: { type: "texture", filterable: false, visibility: ["vertex"] },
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

/**
 * Grass on the patches built by `grassPatch`. Each blade finds its own ground in the terrain's textures, so
 * it follows terrain edits as they happen, and shrinks to nothing in fields, on roads, under buildings, on
 * sand, rock and steep banks, and far from the camera.
 */
export const GrassMaterial = materialType({
    name: "Grass",
    layout,
    defaults: GRASS_DEFAULTS,
    bindings: (world: World) => ({
        heights: world.resource(TerrainTexture).heights!,
        fieldIds: world.resource(TerrainTexture).fieldIds!,
        roads: world.resource(TerrainTexture).roads!,
        cleared: world.resource(ClearedTexture).texture!,
    }),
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
        const ground = std.mix(std.mix(a, b, w.x), std.mix(c, e, w.x), w.y);
        const cell = p.mapSize / CELLS;
        const normal = std.normalize(d.vec3f((a + c - b - e) / 2, cell, (a + b - c - e) / 2));

        // How well grass grows here, 0 to 1.
        const inside = std.step(0, std.min(unit.x, unit.y)) * std.step(std.max(unit.x, unit.y), 1);
        const texel = std.clamp(d.vec2i(std.round(f)), d.vec2i(0), d.vec2i(CELLS));
        const field = std.step(0.5, std.abs(std.textureLoad(layout.$.fieldIds, texel, 0).r));
        const cleared = std.textureLoad(layout.$.cleared, texel, 0).r;
        const roadTexel = std.clamp(d.vec2i(std.round(unit.mul(ROAD_CELLS))), d.vec2i(0), d.vec2i(ROAD_CELLS));
        const road = std.textureLoad(layout.$.roads, roadTexel, 0).xy;
        const verge = std.smoothstep(0.15, 1.2, std.min(road.x, road.y));
        const band = std.smoothstep(p.low, p.low + 0.8, ground) * (1 - std.smoothstep(p.high - 2, p.high, ground));
        const gentle = std.smoothstep(0.68, 0.82, normal.y);
        const suits = inside * (1 - field) * (1 - cleared) * verge * band * gentle;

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
        const height = (0.28 + 0.42 * h2) * (0.6 + 0.8 * meadow) * size;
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
        return {
            world: d.vec4f(xz.x, ground - 0.04 + height * t, xz.y, 1),
            worldNormal: normal,
            shade: std.mix(base, tip, t),
        };
    },
    fragment: (ctx) => {
        "use gpu";
        return d.vec4f(lit(ctx.shade, ctx.worldNormal), 1);
    },
});

export const PlantMaterialPlugin = MaterialPlugin(PlantMaterial);
export const GrassMaterialPlugin = MaterialPlugin(GrassMaterial);
