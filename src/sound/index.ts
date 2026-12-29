import { AudioOutput, Listener, type Plugin } from "@dylanebert/shallot";
import { StandardAudioPlugin } from "@dylanebert/shallot/standard/audio";
import { RtsCamera, RtsCameraPlugin } from "../rts-camera";
import { loadEngineSounds, updateEngines } from "./engines";
import { updateRain } from "./rain";
import { startSoundtrack, updateSoundtrack } from "./soundtrack";
import { listenForFocus } from "./volumes";
import { ConnectPlugin } from "../protocol/local";

/** What is heard: the soundtrack, the engines of the vehicles that are driving, and the rain. */
export const SoundPlugin: Plugin = {
    name: "FarmSound",
    dependencies: [ConnectPlugin, StandardAudioPlugin, RtsCameraPlugin],
    initialize(world) {
        world.add(world.resource(RtsCamera).camera, Listener);
        loadEngineSounds(world);
        listenForFocus(world);
        startSoundtrack(world);
        if (typeof document === "undefined") return;
        // No frames run in a hidden tab, so nothing would stop the engines there. The audio plugin resumes by itself.
        const output = world.resource(AudioOutput);
        const hush = () => {
            if (document.hidden) void output.context?.suspend();
        };
        document.addEventListener("visibilitychange", hush);
        world.onDispose(() => document.removeEventListener("visibilitychange", hush));
    },
    systems: [
        { name: "Sound/Engines", update: updateEngines },
        { name: "Sound/Rain", update: updateRain },
        { name: "Sound/Music", update: updateSoundtrack },
    ],
};
