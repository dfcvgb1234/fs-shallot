import { lit, MaterialPlugin, materialLayout, materialType } from "@dylanebert/shallot/standard/rendering";
import type { World } from "@dylanebert/shallot";
import tgpu from "typegpu";
import * as d from "typegpu/data";
import * as std from "typegpu/std";
import { RESOLUTION } from "../terrain/generate";
import { CROP, CROP_SLOTS, Ground, LOOKS, ROAD_DEEP, ROAD_FAR, STRAW as SWATH, WEED_STEPS } from "../terrain/ground";
import { atlasTexel, pageOf, TerrainTexture, weedPatches } from "../terrain/material";
import { CROP_TYPES, CROPS, type CropType } from "./crop-types";

const CELLS = RESOLUTION - 1;

/** Stalks drawn across one tuft card. */
export const STALKS_PER_CARD = 7;
/** Maize plants drawn across one. */
export const MAIZE_PER_CARD = 2;
/** Blades of grass drawn across one. */
const BLADES_PER_CARD = 11;
/** Weeds drawn across one. */
const WEEDS_PER_CARD = 3;
/** Meters weeds stand when the crop is grown. */
const WEED_HEIGHT = 1.12;
/** Default sway of an ear in the wind, in meters for a crop 1 m tall. */
export const CROP_WIND = 0.09;

const layout = materialLayout(
    d.struct({
        /** seconds, for the wind */
        time: d.f32,
        /** how far the ear of a stalk 1 m tall sways, in meters */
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
        looks: { type: "texture", filterable: false, visibility: ["vertex"] },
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

/** Every crop's own colors and height, by its number in the field looks. */
const perCrop = (of: (crop: CropType) => readonly [number, number, number]) =>
    tgpu.const(d.arrayOf(d.vec3f, CROPS.length), CROPS.map((crop) => d.vec3f(...of(CROP_TYPES[crop]))));
const EARS = perCrop((crop) => crop.ear);
const STRAW = perCrop((crop) => crop.straw);
const HEIGHTS = tgpu.const(d.arrayOf(d.f32, CROPS.length), CROPS.map((crop) => CROP_TYPES[crop].height));

/** The id of the field whose crop stands on a cell: sown, growing, not cut, not under hay, and not on a road. 0 where none does. */
const standingField = tgpu.fn(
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
    const id = (value - CROP) * std.step(CROP, value) * (1 - std.step(CROP + SWATH, value));
    const roadEntry = std.textureLoad(layout.$.roadPages, page, 0).r;
    if (roadEntry === d.u32(0)) {
        return id;
    }
    const road = std.textureLoad(layout.$.roads, atlasTexel(roadEntry, cell), 0);
    // A little past the road's edge, so stalks don't lean over it.
    return id * std.step(0.5, std.min(road.x, road.y) * (ROAD_FAR + ROAD_DEEP) - ROAD_DEEP);
});

/** 1 inside an ellipse with its middle at (x, y) = 0. */
const ellipse = tgpu.fn(
    [d.f32, d.f32],
    d.f32,
)((x, y) => {
    "use gpu";
    return std.step(x * x + y * y, 1);
});

/**
 * Wheat, rye, barley, oats or grass at a point of a card: x whether something is there, y whether it is the ear.
 * `u` runs across one stalk's strip, `t` up the card, `h` is random by stalk, `pixel` a pixel's width in strips,
 * and `grown` 0 to 1.
 */
const cereal = tgpu.fn(
    [d.f32, d.f32, d.f32, d.vec3f, d.f32, d.f32],
    d.vec2f,
)((crop, u, t, h, pixel, grown) => {
    "use gpu";
    const rye = std.step(std.abs(crop - 1), 0.5);
    const barley = std.step(std.abs(crop - 2), 0.5);
    const oats = std.step(std.abs(crop - 3), 0.5);
    const grass = std.step(4.5, crop);
    // Barley leaves room above its ear for the beard.
    const top = (0.72 + 0.28 * h.x) * (1 - 0.13 * barley);
    const x = u - (0.3 + 0.4 * h.y + (h.z - 0.5) * 0.5 * t);
    // Young plants are all leaf, and grass always is: broad blades that narrow to a tip.
    const leafy = std.max(grass, 1 - std.smoothstep(0.35, 0.85, grown));
    const width = std.max(0.07 + leafy * 0.16 * (1 - t / top), pixel * 0.9);
    const stalk = std.step(std.abs(x), width) * std.step(t, top - 0.12 * (1 - leafy));

    const eared = std.step(0.72 + h.x * 0.12, grown) * (1 - grass);
    const long = 0.2 + 0.06 * h.z - 0.02 * rye + 0.14 * oats;
    const e = (t - (top - long)) / long;
    const wide = std.max(0.2 - 0.055 * rye, pixel * 1.2);
    const solid = ellipse(x / wide, e * 2 - 1) * std.step(0, e) * (1 - oats);
    // The beard: fine bristles that spread upward from the ear.
    const spread = x / (0.12 + 0.3 * std.max(e - 0.3, 0));
    const bristle = std.step(0.42, std.fract(spread * 2.5 + h.x)) * std.step(std.abs(spread), 1);
    const beard = barley * bristle * std.step(0.4, e) * std.step(e, 1.75 + 0.2 * h.y);
    // Oats hang loosely, grain by grain, from a spreading head.
    const row = std.floor(e * 6);
    const drop = hash2(d.vec2f(row + h.x * 31, h.y * 17)) - 0.5;
    const reach = 1.1 - std.saturate(e) * 0.8;
    const grain = ellipse((x - drop * reach) / std.max(0.11, pixel), (std.fract(e * 6) - 0.5) * 2.1);
    const panicle = oats * grain * std.step(0, e) * std.step(e, 1);
    const ear = std.max(std.max(solid, beard), panicle) * eared;
    return d.vec2f(std.max(stalk, ear), ear);
});

/** Maize at a point of a card: x whether something is there, y whether it is the cob, z the tassel. */
const maize = tgpu.fn(
    [d.f32, d.f32, d.vec3f, d.f32, d.f32],
    d.vec3f,
)((u, t, h, pixel, grown) => {
    "use gpu";
    const top = 0.84 + 0.16 * h.x;
    const x = u - (0.42 + 0.16 * h.y) - (h.z - 0.5) * 0.1 * t;
    const far = std.abs(x);
    const side = std.step(0, x);
    const stem = std.step(far, std.max(0.035 * (1.3 - t), pixel * 0.7)) * std.step(t, top - 0.08);
    // Long leaves rise from the stem, one side after the other, and arch over.
    const arch = far * 0.42 - far * far * 0.85;
    const y = (t - arch) * 6.5 + side * 0.5 + h.y;
    const leaf = std.floor(y);
    const reach = 0.3 + 0.2 * hash2(d.vec2f(leaf + side * 7, h.x * 13));
    const thick = 0.3 * (1 - far / reach) + pixel * 0.4;
    const base = (leaf + 0.5 - side * 0.5 - h.y) / 6.5;
    const blade = std.step(std.abs(y - leaf - 0.5), thick) * std.step(far, reach) * std.step(0.02, base) * std.step(base, top - 0.14);
    const cob = ellipse((far - 0.055) / 0.055, (t - 0.42 - 0.06 * h.z) / 0.075) * side * std.step(0.75, grown);
    const lines = std.step(std.abs(std.fract(x / (0.02 + (t - top + 0.14) * 0.35) + 0.5) - 0.5), 0.22);
    const tassel = lines * std.step(far, 0.02 + (t - top + 0.14) * 0.6) * std.step(top - 0.12, t) * std.step(t, top) * std.step(0.7, grown);
    return d.vec3f(std.max(std.max(stem, blade), std.max(cob, tassel)), cob, tassel);
});

/** A weed at a point of a card: x whether something is there, y whether it is one of its yellow flowers. */
const weed = tgpu.fn(
    [d.f32, d.f32, d.vec3f, d.f32, d.f32],
    d.vec2f,
)((u, t, h, pixel, grown) => {
    "use gpu";
    const top = 0.7 + 0.3 * h.x;
    const x = u - (0.38 + 0.24 * h.y) - (h.z - 0.5) * 0.2 * t;
    const side = std.step(0, x);
    const far = std.abs(x);
    const stem = std.step(far, std.max(0.035, pixel * 0.6)) * std.step(t, top - 0.06);
    // Broad leaves in turn on either side, large at the bottom and small at the top.
    const y = t * 5 + side * 0.5 + h.y;
    const reach = 0.44 * (1.1 - t / top) + 0.04;
    const rise = std.fract(y) - 0.35 - far * 0.5;
    const leaf = ellipse((far - reach * 0.55) / std.max(reach * 0.6, pixel), rise / 0.3) * std.step(t, top - 0.12);
    // A loose head of small flowers on side shoots.
    const head = (t - top + 0.24) / 0.24;
    const wide = 0.27 * (1.15 - 0.75 * std.saturate(head));
    const dots = ellipse((std.fract(x * 7 + h.x) - 0.5) * 2.6, (std.fract(head * 4 + h.z) - 0.5) * 2.4);
    const flower = dots * std.step(far, wide) * std.step(0, head) * std.step(head, 1) * std.step(0.55 + 0.7 * h.z, grown);
    return d.vec2f(std.max(std.max(stem, leaf), flower), flower);
});

/**
 * Every grain crop and grass, on the tuft cards built by `src/fields/crops.ts`. A card's uv.x runs across it and uv.y up it
 * (0 at the ground, 1 at the tip); uv1.x carries a per-tuft seed in 0–255 that varies the stalks. What grows at a
 * tuft's root, and how far it has come, is read from the field's texel in the looks texture. Tufts whose root has
 * no standing crop shrink to nothing. Where a field is weedy, some tufts are weeds instead.
 */
export const GrainMaterial = materialType({
    name: "Grain",
    layout,
    defaults: { time: 0, wind: CROP_WIND, mapSize: 4096 },
    bindings: (world: World) => {
        const { cover, roads, looks } = world.resource(Ground);
        return {
            heights: world.resource(TerrainTexture).heights!,
            coverPages: cover.table!,
            cover: cover.atlas!,
            roadPages: roads.table!,
            roads: roads.atlas!,
            looks: looks.texture!,
        };
    },
    fragmentInputs: { uv: true, uv1: true },
    /** the crop's number, how grown, how ripe and how far gone it is; and 1 for a tuft of weeds */
    varyings: { look: d.vec4f, weeds: d.f32 },
    vertex: (input) => {
        "use gpu";
        const t = input.uv.y;
        const mapSize = input.parameters.mapSize;
        const root = input.world.xz.add(layout.$.root[input.vidx]);
        const cell = d.vec2i(std.floor(root.add(d.vec2f(mapSize * 0.5))));
        const inMap = std.step(std.max(std.abs(root.x), std.abs(root.y)), mapSize * 0.5);
        const id = standingField(cell) * inMap;
        const texel = std.textureLoad(layout.$.looks, d.vec2i(d.i32(id) % LOOKS, d.i32(std.floor(id / LOOKS))), 0);
        const packed = std.round(texel.r * 255);
        const weediness = std.floor(packed / CROP_SLOTS);
        const crop = packed - weediness * CROP_SLOTS;
        const cover = weediness / WEED_STEPS;
        const stands = std.step(0.5, id) * std.step(0.015, texel.g);
        // Some plants are ahead of others, and what is left too long goes down.
        const ahead = 0.85 + 0.3 * hash2(std.floor(root.mul(5)));
        const stem = HEIGHTS.$[d.i32(crop)] * std.min(texel.g * ahead, 0.9 + 0.1 * texel.g) * (1 - 0.5 * texel.a);
        // Weeds come in patches, small at first, and over the top of a young crop.
        const weeds = std.step(0.004, cover) * std.step(weedPatches(root) * 0.62 + hash2(std.floor(root.mul(9)).add(d.vec2f(3.7, 9.1))) * 0.38, cover * 0.95);
        const lush = std.smoothstep(0, 0.3, cover) * (0.75 + 0.5 * hash2(std.floor(root.mul(7))));
        const tall = std.mix(stem, WEED_HEIGHT * (0.14 + 0.86 * texel.g) * lush, weeds);
        const xz = std.mix(root, input.world.xz, stands);
        const y = groundHeight(root, mapSize) + input.localPos.y * tall * stands;
        const time = input.parameters.time;
        // Rolling gusts travel across the field; a faster flutter is offset per tuft.
        const phase = std.dot(xz, d.vec2f(0.21, 0.13)) - time * 1.4;
        const gust = 0.55 + 0.45 * std.sin(phase) * std.sin(phase * 0.37 + 1.3);
        const flutter = std.sin(time * 4.3 + std.dot(xz, d.vec2f(3.1, 1.7))) * 0.25;
        const bend = t * t * input.parameters.wind * (gust + flutter) * stands * tall;
        return {
            world: d.vec4f(xz.x + bend * 0.8, y - bend * bend * 0.6, xz.y + bend * 0.6, 1),
            worldNormal: input.worldNormal,
            look: d.vec4f(crop, texel.g, texel.b, texel.a),
            weeds,
        };
    },
    fragment: (ctx) => {
        "use gpu";
        const t = ctx.uv.y;
        const k = ctx.uv1.x;
        const crop = std.round(ctx.look.x);
        const grown = ctx.look.y;
        const tallCrop = std.step(std.abs(crop - 4), 0.5);
        const isWeed = std.step(0.5, ctx.weeds);
        const across = ctx.uv.x * std.mix(std.mix(std.mix(STALKS_PER_CARD, BLADES_PER_CARD, std.step(4.5, crop)), MAIZE_PER_CARD, tallCrop), WEEDS_PER_CARD, isWeed);
        const pixel = std.fwidth(across);
        const slot = std.floor(across);
        const u = across - slot;
        const h1 = hash2(d.vec2f(k, slot));
        const h2 = hash2(d.vec2f(slot + 17.3, k * 0.37));
        const h3 = hash2(d.vec2f(k * 1.91 + slot, 5.1));
        const h = d.vec3f(h1, h2, h3);
        // Whether something is there, and whether that is the ear, the tassel or a weed's flower. Only the plant that stands here is worked out.
        let alpha = d.f32(0);
        let ear = d.f32(0);
        let tassel = d.f32(0);
        let bloom = d.f32(0);
        if (isWeed > 0.5) {
            const wild = weed(u, t, h, pixel, grown);
            alpha = wild.x;
            bloom = wild.y;
        } else if (tallCrop > 0.5) {
            const thick = maize(u, t, h, pixel, grown);
            alpha = thick.x;
            ear = thick.y;
            tassel = thick.z;
        } else {
            const thin = cereal(crop, u, t, h, pixel, grown);
            alpha = thin.x;
            ear = thin.y;
        }

        // Most of a card is gaps, which are thrown away: their color and light would be work for nothing.
        if (alpha < 0.5) {
            return d.vec4f(0);
        }

        // Each stalk turns at its own time.
        const ripe = std.saturate(ctx.look.z * 1.5 - h1 * 0.5);
        const tone = hash2(d.vec2f(k * 0.13, 3.7));
        const index = d.i32(crop);
        const straw = STRAW.$[index].mul(0.83 + 0.34 * tone);
        const head = EARS.$[index].mul(0.9 + 0.2 * h1);
        const leaf = std.mix(d.vec3f(0.050, 0.155, 0.018), d.vec3f(0.095, 0.215, 0.030), tone).mul(1 - 0.35 * tallCrop);
        const milk = d.vec3f(0.110, 0.220, 0.036);
        let color = std.mix(std.mix(leaf, straw, ripe), std.mix(milk, head, ripe), ear);
        color = std.mix(color, d.vec3f(0.30, 0.20, 0.07), tassel);
        const herb = std.mix(std.mix(d.vec3f(0.045, 0.110, 0.030), d.vec3f(0.085, 0.170, 0.040), tone), d.vec3f(0.150, 0.130, 0.050), ctx.look.z * 0.55);
        color = std.mix(color, std.mix(herb, d.vec3f(0.780, 0.560, 0.020), bloom), isWeed);
        // Gone over, it turns gray.
        color = std.mix(color, d.vec3f(0.105, 0.085, 0.060), ctx.look.w * 0.85);
        // Darker low in the crop, where little light reaches; seedlings are lit to the ground.
        const shade = 0.22 + 0.78 * std.smoothstep(0.05, 0.85, t);
        color = color.mul(std.mix(1, shade, std.smoothstep(0.05, 0.4, grown)));
        return d.vec4f(lit(color, ctx.worldNormal), alpha);
    },
});

export const GrainMaterialPlugin = MaterialPlugin(GrainMaterial);
