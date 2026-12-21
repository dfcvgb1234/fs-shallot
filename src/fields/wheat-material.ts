import { lit, MaterialPlugin, materialLayout, materialType } from "@dylanebert/shallot/standard/rendering";
import type { World } from "@dylanebert/shallot";
import tgpu from "typegpu";
import * as d from "typegpu/data";
import * as std from "typegpu/std";
import { RESOLUTION } from "../terrain/generate";
import { TerrainTexture } from "../terrain/material";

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
        /** side of the map in meters, to find a fragment's harvest texel */
        mapSize: d.f32,
    }),
    { harvest: { type: "texture", filterable: false } },
);

const hash2 = tgpu.fn(
    [d.vec2f],
    d.f32,
)((p) => {
    "use gpu";
    return std.fract(std.sin(std.dot(p, d.vec2f(127.1, 311.7))) * 43758.5453);
});

/**
 * Ripe wheat on tuft cards built by `src/fields/crops.ts`. A card's uv.x runs across it and uv.y up it
 * (0 at the ground, 1 at the tip); uv1.x carries a per-tuft seed in 0–255 that varies the stalks.
 */
export const WheatMaterial = materialType({
    name: "Wheat",
    layout,
    defaults: { time: 0, wind: WHEAT_WIND, mapSize: 256 },
    bindings: (world: World) => ({ harvest: world.resource(TerrainTexture).harvest! }),
    fragmentInputs: { uv: true, uv1: true },
    vertex: (input) => {
        "use gpu";
        const t = input.uv.y;
        const xz = input.world.xz;
        const time = input.parameters.time;
        // Rolling gusts travel across the field; a faster flutter is offset per tuft.
        const phase = std.dot(xz, d.vec2f(0.21, 0.13)) - time * 1.4;
        const gust = 0.55 + 0.45 * std.sin(phase) * std.sin(phase * 0.37 + 1.3);
        const flutter = std.sin(time * 4.3 + std.dot(xz, d.vec2f(3.1, 1.7))) * 0.25;
        const bend = t * t * input.parameters.wind * (gust + flutter);
        return {
            world: d.vec4f(input.world.x + bend * 0.8, input.world.y - bend * bend * 0.6, input.world.z + bend * 0.6, 1),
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
        // Cut where a harvester has driven.
        const texel = d.vec2i(std.round(ctx.world.xz.div(ctx.parameters.mapSize).add(d.vec2f(0.5)).mul(CELLS)));
        const cut = std.textureLoad(layout.$.harvest, std.clamp(texel, d.vec2i(0), d.vec2i(CELLS)), 0).r;
        const alpha = std.max(stalk, ear) * (1 - cut);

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
