import type { Plugin } from "@dylanebert/shallot";

/**
 * Frames the engine actually ran, counted by a system. The HUD reads this rather than the
 * browser's animation frames, so a stalled engine shows as 0 FPS instead of the display rate.
 */
export const FrameStats = {
    create: () => ({
        /** engine frames since start */
        frames: 0,
        /** slowest frame, in milliseconds, since the HUD last reset it */
        worstMs: 0,
        /** whether the HUD shows the counter */
        shown: false,
    }),
};

export const FrameStatsPlugin: Plugin = {
    name: "FrameStats",
    systems: [
        {
            name: "FrameStats/Count",
            update(world) {
                const stats = world.resource(FrameStats);
                stats.frames++;
                stats.worstMs = Math.max(stats.worstMs, world.time.rawDeltaTime * 1000);
            },
        },
    ],
};
