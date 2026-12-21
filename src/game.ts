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
import { RtsCamera, RtsCameraPlugin, snapPose } from "./rts-camera";
import { randomSeed, regenerate, Terrain, TerrainPlugin } from "./terrain";

/** Start a new world from a fresh random seed and recentre the camera on it. */
export function newWorld(world: World, seed = randomSeed()): void {
    regenerate(world, seed);
    const camera = world.resource(RtsCamera);
    camera.focusX = 0;
    camera.focusZ = 0;
    snapPose(world);
}

export const GamePlugin: Plugin = {
    name: "Game",
    dependencies: [TerrainPlugin, RtsCameraPlugin, SkyPlugin],
    initialize(world) {
        Object.assign(world.resource(GlobalAmbientLight), { color: 0xcfe0ff, brightness: 420 });

        const sun = world.create();
        world.add(sun, Transform, { rotation: lookAtRotation(0, 0, 0, 0.6, -1, -0.45) });
        world.add(sun, DirectionalLight, {
            color: 0xfff0d8,
            illuminance: 7000,
            shadowMapsEnabled: 1,
            maximumDistance: 600,
        });
        world.add(sun, SunDisk, { angularSize: 0.025, glow: 0.6 });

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
                if (world.resource(Devices).keys.pressed.has("KeyR")) newWorld(world);
            },
        },
    ],
};

/** Minimal DOM HUD: seed + controls. Mounted through runApp's `ui` option. */
export function hud(container: HTMLElement, world: World): () => void {
    const panel = document.createElement("div");
    panel.className = "hud";
    panel.innerHTML = `
        <div class="hud-title">Shallot RTS terrain</div>
        <div>Seed: <span data-seed></span></div>
        <div class="hud-keys">
            WASD / arrows / screen edge: pan<br />
            Right-drag: drag map &middot; Middle-drag or Q/E: rotate<br />
            Wheel or +/&minus;: zoom &middot; R: new world
        </div>`;
    container.appendChild(panel);
    const seed = panel.querySelector<HTMLElement>("[data-seed]")!;
    let shown = -1;
    let frame = 0;
    const tick = () => {
        const current = world.resource(Terrain).map?.seed ?? -1;
        if (current !== shown) {
            shown = current;
            seed.textContent = current.toString(16).padStart(8, "0");
        }
        frame = requestAnimationFrame(tick);
    };
    tick();
    return () => {
        cancelAnimationFrame(frame);
        panel.remove();
    };
}
