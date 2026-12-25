import {
    CameraBackground,
    DirectionalLight,
    GlobalAmbientLight,
    lookAtRotation,
    type Plugin,
    SunDisk,
    Transform,
    type World,
} from "@dylanebert/shallot";
import { Sky, SkyPlugin, skyBackgroundHandle } from "@dylanebert/shallot/extras";
import { Devices } from "@dylanebert/shallot/input";
import { Build, BuildPlugin } from "./build";
import { DepthOfFieldPlugin } from "./depth-of-field";
import { FieldsPlugin } from "./fields";
import { CropsPlugin } from "./fields/crops";
import { HarvestPlugin } from "./fields/harvest";
import { FrameStatsPlugin } from "./frame-stats";
import { RtsCamera, RtsCameraPlugin, snapPose } from "./rts-camera";
import { randomSeed, regenerate, requestRegenerate, Terrain, TerrainPlugin } from "./terrain";

/** The sun entity, so its shadow range can follow the map size. */
export const Sun = { create: () => ({ entity: 0, mapVersion: -1 }) };

/** Rebuild the world with a new seed (same settings) and recentre the camera on it.
 *  `now` builds on this thread before returning (tests); otherwise it builds in the background. */
export function newWorld(world: World, seed = randomSeed(), now = false): void {
    if (now) regenerate(world, { seed });
    else requestRegenerate(world, { seed }, 0);
    const camera = world.resource(RtsCamera);
    camera.focusX = 0;
    camera.focusZ = 0;
    snapPose(world);
}

export const GamePlugin: Plugin = {
    name: "Game",
    dependencies: [TerrainPlugin, RtsCameraPlugin, SkyPlugin, FrameStatsPlugin, FieldsPlugin, CropsPlugin, HarvestPlugin, BuildPlugin, DepthOfFieldPlugin],
    initialize(world) {
        // Flat ambient lights every face alike, so it is kept low; the sky fill below gives the shaded side its shape.
        Object.assign(world.resource(GlobalAmbientLight), { color: 0xcfe0ff, brightness: 260 });

        const sun = world.create();
        world.add(sun, Transform, { rotation: lookAtRotation(0, 0, 0, 0.6, -1, -0.45) });
        world.add(sun, DirectionalLight, {
            color: 0xfff0d8,
            illuminance: 7000,
            shadowMapsEnabled: 1,
            maximumDistance: 600,
        });
        world.add(sun, SunDisk, { angularSize: 0.025, glow: 0.6 });
        world.resource(Sun).entity = sun;

        // Skylight from the side away from the sun: without it, faces turned from the sun get only flat
        // ambient, and detail such as wheel hubs and tyre lugs vanishes when seen from that side.
        // No SunDisk, so the sky draws no second sun; no shadows.
        const fill = world.create();
        world.add(fill, Transform, { rotation: lookAtRotation(0, 0, 0, -0.6, -0.8, 0.45) });
        world.add(fill, DirectionalLight, { color: 0xb8d0ff, illuminance: 1600 });

        const sky = world.create();
        world.add(sky, Sky, { cloudCoverage: 0.25, cloudDensity: 0.4, hazeDensity: 0.35 });
        world.add(world.resource(RtsCamera).camera, CameraBackground, {
            background: skyBackgroundHandle(world),
        });
    },
    systems: [
        {
            name: "Game/Regenerate",
            update(world) {
                // While building, R turns the building being placed instead.
                if (world.resource(Build).tool === null && world.resource(Devices).keys.pressed.has("KeyR")) newWorld(world);
            },
        },
        {
            name: "Game/ShadowRange",
            update(world) {
                const sun = world.resource(Sun);
                const terrain = world.resource(Terrain);
                if (sun.mapVersion === terrain.version || !terrain.map) return;
                sun.mapVersion = terrain.version;
                world
                    .storage(DirectionalLight)
                    .maximumDistance.set(sun.entity, Math.max(300, terrain.map.settings.size * 1.6));
            },
        },
    ],
};
