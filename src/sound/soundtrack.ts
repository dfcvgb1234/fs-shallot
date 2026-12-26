import type { World } from "@dylanebert/shallot";

/** The songs, as paths under `public/`. */
export const SONGS = ["music/harvest-noon.mp3", "music/dewdrops-and-seedlings.mp3", "music/timber-and-stone.mp3", "music/blueprints-of-peace.mp3"] as const;

/** Under the engines, which are what the player acts on. */
const VOLUME = 0.4;

/** Any song but the one that just ended. `random` is 0 up to 1. */
export function nextSong(last: string | null, random = Math.random()): string {
    const others = SONGS.filter((song) => song !== last);
    return others[Math.floor(random * others.length)]!;
}

/**
 * Play the songs one after another, in random order, until the world is gone. They are streamed: decoded
 * whole, as the engine's own clips are, they would take hundreds of megabytes.
 */
export function startSoundtrack(world: World): void {
    if (typeof Audio === "undefined") return;
    const audio = new Audio();
    audio.volume = VOLUME;
    let song: string | null = null;
    /** songs in a row that would not load */
    let failed = 0;

    // Browsers refuse sound until the player has clicked or pressed a key: every one of those tries again.
    const play = () => {
        if (audio.paused && !document.hidden && failed < SONGS.length) audio.play().catch(() => {});
    };
    const next = () => {
        song = nextSong(song);
        audio.src = new URL(song, document.baseURI).href;
        play();
    };
    const events = new AbortController();
    const { signal } = events;
    audio.addEventListener("ended", next, { signal });
    audio.addEventListener("playing", () => (failed = 0), { signal });
    audio.addEventListener(
        "error",
        () => {
            console.warn(`song ${song} failed to load`);
            if (++failed < SONGS.length) next();
        },
        { signal },
    );
    for (const gesture of ["pointerup", "click", "keydown"]) document.addEventListener(gesture, play, { signal });
    // The game stands still in a hidden tab, and so does its music.
    document.addEventListener("visibilitychange", () => (document.hidden ? audio.pause() : play()), { signal });
    world.onDispose(() => {
        events.abort();
        audio.pause();
        audio.removeAttribute("src");
    });
    next();
}
