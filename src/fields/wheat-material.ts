import { lit, MaterialPlugin, materialLayout, materialType } from "@dylanebert/shallot/standard/rendering";
import type { World } from "@dylanebert/shallot";
import tgpu from "typegpu";
import * as d from "typegpu/data";
import * as std from "typegpu/std";
import { RESOLUTION } from "../terrain/generate";
import { CROP, CUT, Ground, ROAD_DEEP, ROAD_FAR } from "../terrain/ground";
import { atlasTexel, pageOf, TerrainTexture } from "../terrain/material";

const CELLS = RESOLUTION - 1;

/** Stalks drawn across one tuft card. */
export const STALKS_PER_CARD = 7;
/** Default sway of an ear in the wind, in meters. */
export const WHEAT_WIND = 0.09;

const layout = materialLayout(
    d.struct({
        /** seconds, for the wind */
        time: d.f32,
        /** how far the ear of a stalk sways, in meters */
        wind: d.f32,
        /** side of the map in meters */
        mapSize: d.f32,
    }),
    {
        /** from a vertex to its tuft's root, on the ground plane */
        root: { type: "attribute", element: d.vec2f },
        heights: { type: "texture", filterable: false, visibility: ["vertex"] },
        coverPages: { type: "texture", sampleType: "uint", visibility: ["vertex"] },
        cover: { type: "texture", sampleType: "uint", visibility: ["vertex"] },
        roadPages: { type: "texture", sampleType: "uint", visibility: ["vertex"] },
        roads: { type: "texture", filterable: false, visibility: ["vertex"] },
    },
);

const hash2 = tgpu.fn(
    [d.vec2f],
    d.f32,
)((p) => {
    "use gpu";
    return std.fract(std.sin(std.dot(p, d.vec2f(127.1, 311.7))) * 43758.5453);
});

const heightTexel = tgpu.fn(
    [d.vec2i],
    d.f32,
)((texel) => {
    "use gpu";
    return std.textureLoad(layout.$.heights, std.clamp(texel, d.vec2i(0), d.vec2i(CELLS)), 0).r;
});

/** Terrain height, over the same triangles as `heightAt`. */
const groundHeight = tgpu.fn(
    [d.vec2f, d.f32],
    d.f32,
)((xz, mapSize) => {
    "use gpu";
    const f = std.clamp(xz.div(mapSize).add(d.vec2f(0.5)).mul(CELLS), d.vec2f(0), d.vec2f(CELLS - 0.001));
    const i = d.vec2i(std.floor(f));
    const t = std.fract(f);
    const a = heightTexel(i);
    const b = heightTexel(i.add(d.vec2i(1, 0)));
    const c = heightTexel(i.add(d.vec2i(0, 1)));
    const e = heightTexel(i.add(d.vec2i(1, 1)));
    const low = a + (b - a) * t.x + (c - a) * t.y;
    const high = e + (c - e) * (1 - t.x) + (b - e) * (1 - t.y);
    return std.select(high, low, t.x + t.y <= 1);
});

/** 1 where a crop stands on a cell: sown, growing, not cut, and not on a road. */
const cropStands = tgpu.fn(
    [d.vec2i],
    d.f32,
)((cell) => {
    "use gpu";
    const page = pageOf(cell);
    const entry = std.textureLoad(layout.$.coverPages, page, 0).r;
    if (entry === d.u32(0)) {
        return 0;
    }
    const value = d.f32(std.textureLoad(layout.$.cover, atlasTexel(entry, cell), 0).r);
    const stands = std.step(CROP, value) * (1 - std.step(CUT, value));
    const roadEntry = std.textureLoad(layout.$.roadPages, page, 0).r;
    if (roadEntry === d.u32(0)) {
        return stands;
    }
    const road = std.textureLoad(layout.$.roads, atlasTexel(roadEntry, cell), 0);
    // A little past the road's edge, so stalks don't lean over it.
    return stands * std.step(0.5, std.min(road.x, road.y) * (ROAD_FAR + ROAD_DEEP) - ROAD_DEEP);
});

/**
 * Ripe wheat on tuft cards built by `src/fields/crops.ts`. A card's uv.x runs across it and uv.y up it
 * (0 at the ground, 1 at the tip); uv1.x carries a per-tuft seed in 0–255 that varies the stalks.
 * Tufts whose root has no standing crop shrink to nothing.
 */
export const WheatMaterial = materialType({
    name: "Wheat",
    layout,
    defaults: { time: 0, wind: WHEAT_WIND, mapSize: 4096 },
    bindings: (world: World) => {
        const { cover, roads } = world.resource(Ground);
        return {
            heights: world.resource(TerrainTexture).heights!,
            coverPages: cover.table!,
            cover: cover.atlas!,
            roadPages: roads.table!,
            roads: roads.atlas!,
        };
    },
    fragmentInputs: { uv: true, uv1: true },
    vertex: (input) => {
        "use gpu";
        const t = input.uv.y;
        const mapSize = input.parameters.mapSize;
        const root = input.world.xz.add(layout.$.root[input.vidx]);
        const cell = d.vec2i(std.floor(root.add(d.vec2f(mapSize * 0.5))));
        const inMap = std.step(std.max(std.abs(root.x), std.abs(root.y)), mapSize * 0.5);
        const stands = cropStands(cell) * inMap;
        const xz = std.mix(root, input.world.xz, stands);
        const y = groundHeight(root, mapSize) + input.localPos.y * stands;
        const time = input.parameters.time;
        // Rolling gusts travel across the field; a faster flutter is offset per tuft.
        const phase = std.dot(xz, d.vec2f(0.21, 0.13)) - time * 1.4;
        const gust = 0.55 + 0.45 * std.sin(phase) * std.sin(phase * 0.37 + 1.3);
        const flutter = std.sin(time * 4.3 + std.dot(xz, d.vec2f(3.1, 1.7))) * 0.25;
        const bend = t * t * input.parameters.wind * (gust + flutter) * stands;
        return {
            world: d.vec4f(xz.x + bend * 0.8, y - bend * bend * 0.6, xz.y + bend * 0.6, 1),
            worldNormal: input.worldNormal,
        };
    },
    fragment: (ctx) => {
        "use gpu";
        const t = ctx.uv.y;
        const k = ctx.uv1.x;
        const across = ctx.uv.x * STALKS_PER_CARD;
        const slot = std.floor(across);
        const u = across - slot;
        const h1 = hash2(d.vec2f(k, slot));
        const h2 = hash2(d.vec2f(slot + 17.3, k * 0.37));
        const h3 = hash2(d.vec2f(k * 1.91 + slot, 5.1));
        // Each stalk: its own height and lean; at least about a pixel wide so distant fields stay solid.
        const top = 0.72 + 0.28 * h1;
        const center = 0.3 + 0.4 * h2 + (h3 - 0.5) * 0.5 * t;
        const pixel = std.fwidth(across);
        const stalkWidth = std.max(0.07, pixel * 0.9);
        const stalk = std.step(std.abs(u - center), stalkWidth) * std.step(t, top - 0.12);
        // The ear: a slim ellipse on the top fifth of the stalk.
        const earLength = 0.2 + 0.06 * h3;
        const earT = (t - (top - earLength)) / earLength;
        const earX = (u - center) / std.max(0.2, pixel * 1.2);
        const ear = std.step(earX * earX + (earT * 2 - 1) * (earT * 2 - 1), 1) * std.step(0, earT);
        const alpha = std.max(stalk, ear);

        const tone = hash2(d.vec2f(k * 0.13, 3.7));
        const straw = std.mix(d.vec3f(0.30, 0.16, 0.022), d.vec3f(0.42, 0.24, 0.04), tone);
        const head = std.mix(d.vec3f(0.58, 0.30, 0.03), d.vec3f(0.70, 0.40, 0.06), h1);
        let color = std.mix(straw, head, ear);
        // Darker low in the crop, where little light reaches.
        color = color.mul(0.22 + 0.78 * std.smoothstep(0.05, 0.85, t));
        return d.vec4f(lit(color, ctx.worldNormal), alpha);
    },
});

export const WheatMaterialPlugin = MaterialPlugin(WheatMaterial);
