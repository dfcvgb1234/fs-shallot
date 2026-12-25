import tgpu from "typegpu";
import * as d from "typegpu/data";
import { defocus } from "./focus";

// Radii are fractions of the screen height. Half-resolution images hold color in rgb and the signed
// radius (prefilter) or the blur's coverage (blur) in alpha. Passes load depth sample zero.

export const Settings = d.struct({
    near: d.f32,
    /** view distance in focus, meters */
    focus: d.f32,
    /** largest blur radius */
    radius: d.f32,
    /** width / height */
    aspect: d.f32,
    /** size of a half-resolution texel in uv */
    texel: d.vec2f,
});

const visibility: ["fragment"] = ["fragment"];
const color = { texture: d.texture2d(d.f32), visibility };
const settings = { uniform: Settings, visibility };
const sampler = { sampler: "filtering", visibility } as const;
const depth = { texture: d.textureDepth2d(), visibility };
const depthMultisampled = { texture: d.textureDepthMultisampled2d(), visibility };

export const prefilterLayout = tgpu.bindGroupLayout({ image: color, settings, depth }).$idx(0);
export const prefilterLayoutMultisampled = tgpu
    .bindGroupLayout({ image: color, settings, depth: depthMultisampled })
    .$idx(0);
export const blurLayout = tgpu.bindGroupLayout({ image: color, settings, sampler }).$idx(0);
export const compositeLayout = tgpu
    .bindGroupLayout({ image: color, settings, depth, blurred: color, sampler })
    .$idx(0);
export const compositeLayoutMultisampled = tgpu
    .bindGroupLayout({ image: color, settings, depth: depthMultisampled, blurred: color, sampler })
    .$idx(0);

/** Halve the image. Sharp texels count for little, so they don't smear into a blurred neighbour, and
 *  very bright ones are held back, so they don't flicker. */
export function prefilterFragment(layout: typeof prefilterLayout | typeof prefilterLayoutMultisampled) {
    const prefilter = tgpu.fn([d.vec2f], d.vec4f)(`(position: vec2f) -> vec4f {
        let g = bound.settings;
        let last = vec2i(textureDimensions(bound.image)) - 1;
        let base = vec2i(position) * 2;
        var color = vec3f(0);
        var radius = 0.0;
        var total = 0.0;
        for (var i = 0; i < 4; i++) {
            let at = min(base + vec2i(i & 1, i >> 1), last);
            let texel = textureLoad(bound.image, at, 0).rgb;
            let r = defocus(textureLoad(bound.depth, at, 0), g.near, g.focus) * g.radius;
            let weight = (abs(r) + 0.0001) / (1.0 + max(texel.r, max(texel.g, texel.b)));
            color += texel * weight;
            radius += r * weight;
            total += weight;
        }
        return vec4f(color, radius) / total;
    }`).$uses({ bound: layout.$, defocus });
    return tgpu.fragmentFn({ in: { position: d.builtin.position }, out: d.vec4f })((input) => {
        "use gpu";
        return prefilter(input.position.xy);
    });
}

/**
 * Gather a disc of samples into two layers. Behind: a sample counts only as far as both it and this
 * pixel are blurred, so sharp subjects don't bleed into the background. In front: a sample counts as
 * far as its own blur reaches, so near objects spread over what is behind them.
 */
const blur = tgpu.fn([d.vec2f], d.vec4f)(`(uv: vec2f) -> vec4f {
    const COUNT = 40;
    const TURN = mat2x2f(-0.7373688, 0.6754903, -0.6754903, -0.7373688); // the golden angle
    let g = bound.settings;
    let margin = g.texel.y * 2.0;
    let center = textureSampleLevel(bound.image, bound.sampler, uv, 0.0);
    var behind = vec4f(0);
    var front = vec4f(0);
    var direction = vec2f(1, 0);
    for (var i = 0; i < COUNT; i++) {
        let reach = sqrt((f32(i) + 0.5) / f32(COUNT)) * g.radius;
        let at = uv + direction * reach / vec2f(g.aspect, 1);
        direction = TURN * direction;
        let texel = textureSampleLevel(bound.image, bound.sampler, at, 0.0);
        let far = max(min(center.a, texel.a), 0.0);
        behind += vec4f(texel.rgb, 1) * saturate((far - reach + margin) / margin);
        let near = max(-texel.a, 0.0);
        // A small blur lands on few of the samples, so each stands for a larger part of its disc.
        let share = g.radius * g.radius / max(near * near, margin * margin);
        front += vec4f(texel.rgb, 1) * share
            * saturate((near - reach + margin) / margin)
            * smoothstep(0.5 * margin, margin, near);
    }
    let back = select(center.rgb, behind.rgb / max(behind.a, 0.0001), behind.a > 0.0);
    let over = front.rgb / max(front.a, 0.0001);
    let coverage = saturate(front.a / f32(COUNT));
    return vec4f(mix(back, over, coverage), coverage);
}`).$uses({ bound: blurLayout.$ });

export const blurFragment = tgpu.fragmentFn({ in: { uv: d.vec2f }, out: d.vec4f })((input) => {
    "use gpu";
    return blur(input.uv);
});

/** Lay the blurred image over the sharp one where the pixel is out of focus or something near covers it. */
export function compositeFragment(layout: typeof compositeLayout | typeof compositeLayoutMultisampled) {
    const composite = tgpu.fn([d.vec2f, d.vec2f], d.vec4f)(`(position: vec2f, uv: vec2f) -> vec4f {
        let g = bound.settings;
        let at = vec2i(position);
        let sharp = textureLoad(bound.image, at, 0);
        // A small tent smooths the grain left by the disc's gaps.
        let o = g.texel * 0.5;
        let blurred = (textureSampleLevel(bound.blurred, bound.sampler, uv + vec2f(-o.x, -o.y), 0.0)
            + textureSampleLevel(bound.blurred, bound.sampler, uv + vec2f(o.x, -o.y), 0.0)
            + textureSampleLevel(bound.blurred, bound.sampler, uv + vec2f(-o.x, o.y), 0.0)
            + textureSampleLevel(bound.blurred, bound.sampler, uv + vec2f(o.x, o.y), 0.0)) * 0.25;
        let radius = defocus(textureLoad(bound.depth, at, 0), g.near, g.focus) * g.radius;
        let own = smoothstep(0.25 * g.texel.y, 2.0 * g.texel.y, abs(radius));
        let amount = own + blurred.a - own * blurred.a;
        return vec4f(mix(sharp.rgb, blurred.rgb, amount), sharp.a);
    }`).$uses({ bound: layout.$, defocus });
    return tgpu.fragmentFn({ in: { position: d.builtin.position, uv: d.vec2f }, out: d.vec4f })((input) => {
        "use gpu";
        return composite(input.position.xy, input.uv);
    });
}
