import type { World } from "@dylanebert/shallot";
import { type Checks, within, yesNo } from "../preferences";

/** The choices on the Audio page. Volumes go from 0 to 1, which is as loud as each was made. */
export interface Audio {
    /** goes for everything there is to hear */
    all: number;
    music: number;
    machines: number;
    weather: number;
    /** whether nothing is heard while another window is in front */
    quietBehind: boolean;
}

export const AUDIO: Checks<Audio> = { all: within(0, 1), music: within(0, 1), machines: within(0, 1), weather: within(0, 1), quietBehind: yesNo };

export const Volumes = {
    create: () => ({
        choices: { all: 1, music: 1, machines: 1, weather: 1, quietBehind: false } as Audio,
        /** whether another window is in front now */
        behind: false,
    }),
};

export const currentAudio = (world: World): Audio => world.resource(Volumes).choices;
export function applyAudio(world: World, change: Partial<Audio>): void {
    Object.assign(world.resource(Volumes).choices, change);
}

/** What the loudness of a kind of sound is multiplied by. Squared, as ears go by ratios: halfway along a slider sounds about half as loud. */
export function gainOf(world: World, kind: "music" | "machines" | "weather"): number {
    const { choices, behind } = world.resource(Volumes);
    return behind && choices.quietBehind ? 0 : (choices.all * choices[kind]) ** 2;
}

/** Keep up with whether another window is in front. */
export function listenForFocus(world: World): void {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const state = world.resource(Volumes);
    const events = new AbortController();
    const look = (behind: boolean) => () => (state.behind = behind);
    window.addEventListener("focus", look(false), events);
    window.addEventListener("blur", look(true), events);
    state.behind = !document.hasFocus();
    world.onDispose(() => events.abort());
}
