import { play, registerClip, Sound, type World } from "@dylanebert/shallot";
import { look } from "../protocol";
import { RtsCamera } from "../rts-camera";
import { mulberry32 } from "../terrain/noise";
import { WeatherLook } from "../weather/look";
import { gainOf } from "./volumes";

/** The sound of rain, and whether it is heard now. */
export const RainSound = {
    create: () => ({
        clip: null as number | null,
        /** the Sound entity, while it rains */
        sound: null as number | null,
    }),
};

/** Seconds of rain, over and over, and seconds in which its end runs over into its start so that no seam is heard. */
const LENGTH = 6;
const SEAM = 0.5;
const RATE = 24_000;
const LOUDEST = 0.35;
/** Meters away at which half of it is left. */
const HALF_AT = 250;

/** Noise that hisses like rain: without its lowest notes, and with the highest taken down. */
export function rainNoise(rate: number): Float32Array {
    const random = mulberry32(0x7a1);
    const [length, seam] = [Math.floor(LENGTH * rate), Math.floor(SEAM * rate)];
    const all = new Float32Array(length + seam);
    const [low, high] = [1 - Math.exp((-2 * Math.PI * 350) / rate), 1 - Math.exp((-2 * Math.PI * 4500) / rate)];
    let [deep, soft] = [0, 0];
    for (let i = 0; i < all.length; i++) {
        soft += (random() * 2 - 1 - soft) * high;
        deep += (soft - deep) * low;
        all[i] = (soft - deep) * 0.6;
    }
    const out = all.slice(0, length);
    for (let i = 0; i < seam; i++) {
        const t = i / seam;
        out[i] = all[i]! * Math.sqrt(t) + all[length + i]! * Math.sqrt(1 - t);
    }
    return out;
}

/** How loud it is, for how hard it rains (0 to 1) and how far off the camera looks. */
export const rainVolume = (rain: number, distance: number): number => (LOUDEST * rain) / (1 + distance / HALF_AT);

/** Let the rain be heard for as long as it is seen to fall. It is silent while the game stands still. */
export function updateRain(world: World): void {
    const state = world.resource(RainSound);
    const { running, weather } = look(world, "moment")!;
    const rain = running && weather ? (world.resource(WeatherLook).now?.rain ?? 0) : 0;
    if (rain < 0.02) {
        if (state.sound !== null) world.destroy(state.sound);
        state.sound = null;
        return;
    }
    state.clip ??= registerClip(world, rainNoise(RATE), RATE, "rain");
    const volume = rainVolume(rain, world.resource(RtsCamera).shownDistance) * gainOf(world, "weather");
    if (state.sound === null) state.sound = play(world, state.clip, { loop: true, volume });
    else world.storage(Sound).volume.set(state.sound, volume);
}
