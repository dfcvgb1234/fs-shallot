import { play, Sound, Transform, type World } from "@dylanebert/shallot";
import { loadClip } from "@dylanebert/shallot/standard/audio";
import { Clock } from "../economy/clock";
import { RtsCamera } from "../rts-camera";
import { ModelAssets } from "../assets";
import { type Vehicle, VEHICLE_MODELS, Vehicles } from "../vehicles";
import { gainOf } from "./volumes";

/** Engine sounds, and the vehicles that are heard now. */
export const Engines = {
    create: () => ({
        /** loaded clips by path */
        clips: new Map<string, number>(),
        /** the Sound entity of every vehicle that is driving */
        running: new Map<Vehicle, number>(),
    }),
};

/** Volume right beside the camera, and meters away at which half of it is left. */
const LOUDEST = 1;
const HALF_AT = 200;

/** Most engines that are heard at once: the nearest. */
const MOST = 16;

/** How loud an engine is from so many meters away. Gentler than in the open air, as the camera is mostly high up. */
export const engineVolume = (distance: number): number => LOUDEST / (1 + distance / HALF_AT);

/** Load the engine sounds behind the game. One that fails is reported and stays silent. */
export function loadEngineSounds(world: World): void {
    if (typeof AudioContext === "undefined") return;
    const { base } = world.resource(ModelAssets);
    const paths = new Set(VEHICLE_MODELS.map((Model) => new Model().engineSound).filter((path) => path !== null));
    for (const path of paths)
        loadClip(world, new URL(path, base).href).then(
            (clip) => world.resource(Engines).clips.set(path, clip),
            (error) => console.warn(`engine sound ${path} failed to load`, error),
        );
}

/** Loop the sound of every vehicle that is driving, and stop it when the vehicle does. */
export function updateEngines(world: World): void {
    const { clips, running } = world.resource(Engines);
    const loudness = gainOf(world, "machines");
    const passing = world.resource(Clock).running;
    const { translation } = world.storage(Transform);
    const { camera } = world.resource(RtsCamera);
    const [cx, cy, cz] = [translation.x.get(camera), translation.y.get(camera), translation.z.get(camera)];
    const away = ({ position }: Vehicle) => Math.hypot(position[0] - cx, position[1] - cz);
    let heard = passing ? world.resource(Vehicles).list.filter((vehicle) => vehicle.driving && vehicle.engineSound !== null) : [];
    if (heard.length > MOST) heard = heard.sort((a, b) => away(a) - away(b)).slice(0, MOST);
    const driving = new Set(heard);
    for (const [vehicle, sound] of running) {
        if (driving.has(vehicle)) continue;
        world.destroy(sound);
        running.delete(vehicle);
    }
    for (const vehicle of driving) {
        const clip = vehicle.engineSound === null ? undefined : clips.get(vehicle.engineSound);
        if (clip === undefined) continue;
        const [x, z] = vehicle.position;
        const [dx, dy, dz] = [x - cx, vehicle.groundPose(world).translation[1] - cy, z - cz];
        const distance = Math.max(Math.hypot(dx, dy, dz), 1e-3);
        // The engine's own falloff is made for someone on foot and leaves nothing at this height. So the sound
        // sits a meter from the camera, toward the vehicle, for left and right, and its volume has the distance.
        const position = [cx + dx / distance, cy + dy / distance, cz + dz / distance] as const;
        const volume = engineVolume(distance) * loudness;
        const sound = running.get(vehicle);
        if (sound === undefined) {
            running.set(vehicle, play(world, clip, { loop: true, volume, position }));
            continue;
        }
        translation.set(sound, ...position);
        world.storage(Sound).volume.set(sound, volume);
    }
}
