import { DirectionalLight, type Plugin, Resolution, ShadowFilteringMethod, ShadowFilteringMethodMode, type World } from "@dylanebert/shallot";
import { Views } from "@dylanebert/shallot/rendering";
import { DirectionalLightShadowMap } from "@dylanebert/shallot/standard/rendering";
import { lightDrawing } from "./light-drawing";
import { RtsCamera, RtsCameraPlugin } from "./rts-camera";
import { CROP_DISTANCE } from "./terrain";
import { TerrainMaterial } from "./terrain/material";
import { TerrainView } from "./terrain/view";

/** How sharp shadows are, from the dearest to none. */
export const SHADOWS = ["sharp", "soft", "off"] as const;
export type Shadows = (typeof SHADOWS)[number];

/** Texels along a side of each shadow map. */
const SHADOW_SIZE: Record<Shadows, number> = { sharp: 2048, soft: 1024, off: 1024 };

/** The smallest share of the screen's resolution the world can be drawn at. */
export const LEAST_RESOLUTION = 0.5;

/** Meters from the camera crops can be set to be drawn as stalks. */
export const CROP_DISTANCES = { least: 160, most: 480 };

/** The sizes the panels can have, for screens where they come out too small or too large. */
export const INTERFACE_SIZES = [0.8, 0.9, 1, 1.1, 1.25, 1.5] as const;

/** How finely the world is drawn, for slower machines. The panels are always as sharp as the screen. */
export const Picture = {
    create: () => ({
        /** share of the screen's resolution, along each side */
        resolution: 1,
        shadows: "sharp" as Shadows,
        /** how thick the grass is, from 0 (none) to 1 */
        grass: 0.7,
        /** meters from the camera within which crops are stalks; past it the ground is colored like them */
        cropDistance: CROP_DISTANCE,
        /** how large the panels are, 1 being as they were drawn */
        interfaceSize: 1 as number,
    }),
};

/** The sun entity, and how far from the camera it casts shadows. */
export const Sun = { create: () => ({ entity: 0, range: 0 }) };

/** Meters shadows reach at least. */
const LEAST_RANGE = 300;
const STEP = 1.5;
/** Meters the first shadow map reaches from which on two maps do, rather than three. */
const FAR_UP = 100;

/**
 * How far from the camera shadows reach, how far the first and finest shadow map does, and into how many maps the way is split,
 * when the camera looks at something so many meters away. All go in steps, so shadows don't shimmer while zooming.
 */
export function shadowReach(distance: number): { range: number; first: number; maps: number } {
    // A little past what the camera looks at: a range for the whole map would leave machines up close without any.
    const range = Math.max(LEAST_RANGE, LEAST_RANGE * STEP ** Math.ceil(Math.log((distance * 2.5) / LEAST_RANGE) / Math.log(STEP)));
    // The first map covers what is looked at. Nothing is much nearer to a camera that looks down from above.
    const first = Math.min(range / STEP, 10 * STEP ** Math.max(0, Math.ceil(Math.log((distance * 1.1) / 10) / Math.log(STEP))));
    // Everything near the edge of a map is drawn into the next as well. From high up the first does most of the way,
    // and one more is enough for the rest.
    return { range, first, maps: first > FAR_UP ? 2 : 3 };
}

function castShadows(world: World): void {
    const sun = world.resource(Sun);
    if (!sun.entity) return;
    const { shadows } = world.resource(Picture);
    const light = world.storage(DirectionalLight);
    const enabled = shadows === "off" || lightDrawing() ? 0 : 1;
    if (light.shadowMapsEnabled.get(sun.entity) !== enabled) light.shadowMapsEnabled.set(sun.entity, enabled);
    const map = world.resource(DirectionalLightShadowMap);
    if (map.size !== SHADOW_SIZE[shadows]) map.size = SHADOW_SIZE[shadows];
    const { camera, shownDistance } = world.resource(RtsCamera);
    // One sample a pixel rather than nine. The texels are twice as large, which keeps the edges soft.
    const method = shadows === "sharp" ? ShadowFilteringMethodMode.Gaussian : ShadowFilteringMethodMode.Hardware2x2;
    if (!world.has(camera, ShadowFilteringMethod)) world.add(camera, ShadowFilteringMethod, { method });
    else if (world.storage(ShadowFilteringMethod).method.get(camera) !== method) world.storage(ShadowFilteringMethod).method.set(camera, method);
    const { range, first, maps } = shadowReach(shownDistance);
    if (sun.range === range && light.firstCascadeFarBound.get(sun.entity) === Math.fround(first)) return;
    sun.range = range;
    light.maximumDistance.set(sun.entity, range);
    light.firstCascadeFarBound.set(sun.entity, first);
    light.numCascades.set(sun.entity, maps);
}

function sizePicture(world: World): void {
    const { camera } = world.resource(RtsCamera);
    const view = world.resource(Views).get(camera);
    // Pictures drawn into a texture, and the checks that draw little, have a size of their own.
    if (!view?.canvas || lightDrawing()) return;
    const { resolution } = world.resource(Picture);
    if (resolution >= 1) {
        if (world.has(camera, Resolution)) world.remove(camera, Resolution);
        return;
    }
    // As the engine does, no more than two pixels to one of the page.
    const height = Math.max(1, Math.round(view.clientHeight * Math.min(Math.max(window.devicePixelRatio || 1, 1), 2) * resolution));
    if (!world.has(camera, Resolution)) world.add(camera, Resolution, { width: 0, height });
    else if (world.storage(Resolution).height.get(camera) !== height) world.storage(Resolution).height.set(camera, height);
}

/** Color the ground like the crops from where they are no longer drawn. */
function fadeCrops(world: World): void {
    const ground = world.resource(TerrainView).material;
    if (ground) world.resource(TerrainMaterial).update(ground, { cropDistance: world.resource(Picture).cropDistance });
}

export const PicturePlugin: Plugin = {
    name: "Picture",
    dependencies: [RtsCameraPlugin],
    systems: [
        { name: "Picture/Shadows", update: castShadows },
        { name: "Picture/Crops", update: fadeCrops },
        { name: "Picture/Size", update: sizePicture },
    ],
};
