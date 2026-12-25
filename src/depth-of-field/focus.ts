import tgpu from "typegpu";
import * as d from "typegpu/data";
import * as std from "typegpu/std";

/** Zoom distances, in meters, between which the effect fades: full up close, gone in the overview.
 *  Absolute rather than a share of the zoom range, which grows with the map. */
export const FULL_DISTANCE = 25;
export const NONE_DISTANCE = 160;

/** Largest blur radius at strength 1, as a fraction of the screen height. */
export const MAX_BLUR = 0.02;

/** Defocus up to this stays perfectly sharp, so the subject isn't a single sharp line. */
export const SHARP_BAND = 0.08;

/** How much of the effect to show at a zoom distance: 1 up close, easing to 0 in the overview. */
export function zoomFade(distance: number): number {
    const t = Math.max(0, Math.min(1, (NONE_DISTANCE - distance) / (NONE_DISTANCE - FULL_DISTANCE)));
    return t * t * (3 - 2 * t);
}

/**
 * Blur for a stored depth as a share of the largest radius: 0 in focus, toward 1 behind the focus
 * (the sky is 1), down to -1 in front of it. Callable from the shader and from tests.
 * The engine's depth is near / viewDepth, so (viewDepth - focus) / viewDepth needs no division.
 */
export const defocus = tgpu.fn([d.f32, d.f32, d.f32], d.f32)((depth, near, focus) => {
    "use gpu";
    const amount = std.clamp(1 - (focus * depth) / near, -1, 1);
    return (std.sign(amount) * std.max(std.abs(amount) - SHARP_BAND, 0)) / (1 - SHARP_BAND);
});
