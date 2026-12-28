import { DirectionalLight, type Plugin, Resolution, type World } from "@dylanebert/shallot";
import { Views } from "@dylanebert/shallot/rendering";
import { DirectionalLightShadowMap } from "@dylanebert/shallot/standard/rendering";
import { lightDrawing } from "./light-drawing";
import { RtsCamera, RtsCameraPlugin } from "./rts-camera";

/** How sharp shadows are, from the dearest to none. */
export const SHADOWS = ["sharp", "soft", "off"] as const;
export type Shadows = (typeof SHADOWS)[number];

/** Texels along a side of each shadow map. */
const SHADOW_SIZE: Record<Shadows, number> = { sharp: 2048, soft: 1024, off: 1024 };

/** The smallest share of the screen's resolution the world can be drawn at. */
export const LEAST_RESOLUTION = 0.5;

/** How finely the world is drawn, for slower machines. The panels are always as sharp as the screen. */
export const Picture = {
    create: () => ({
        /** share of the screen's resolution, along each side */
        resolution: 1,
        shadows: "sharp" as Shadows,
    }),
};

/** The sun entity, and how far from the camera it casts shadows. */
export const Sun = { create: () => ({ entity: 0, range: 0 }) };

/** Shadow maps, each for a stretch of the way from the camera: past the first, each covers a few times more than the one before. */
const SHADOW_MAPS = 3;
/** Meters shadows reach at least. */
const LEAST_RANGE = 300;
const STEP = 1.5;

/**
 * How far from the camera shadows reach, and how far the first and finest shadow map does, when the camera looks at something so
 * many meters away. Both go in steps, so shadows don't shimmer while zooming.
 */
export function shadowReach(distance: number): { range: number; first: number } {
    // A little past what the camera looks at: a range for the whole map would leave machines up close without any.
    const range = Math.max(LEAST_RANGE, LEAST_RANGE * STEP ** Math.ceil(Math.log((distance * 2.5) / LEAST_RANGE) / Math.log(STEP)));
    // The first map covers what is looked at. Nothing is much nearer to a camera that looks down from above.
    const first = Math.min(range / STEP, 10 * STEP ** Math.max(0, Math.ceil(Math.log((distance * 1.1) / 10) / Math.log(STEP))));
    return { range, first };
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
    const { range, first } = shadowReach(world.resource(RtsCamera).shownDistance);
    if (sun.range === range && light.firstCascadeFarBound.get(sun.entity) === Math.fround(first)) return;
    sun.range = range;
    light.maximumDistance.set(sun.entity, range);
    light.firstCascadeFarBound.set(sun.entity, first);
    light.numCascades.set(sun.entity, SHADOW_MAPS);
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

export const PicturePlugin: Plugin = {
    name: "Picture",
    dependencies: [RtsCameraPlugin],
    systems: [
        { name: "Picture/Shadows", update: castShadows },
        { name: "Picture/Size", update: sizePicture },
    ],
};
