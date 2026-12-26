import type { Plugin, World } from "@dylanebert/shallot";

/** Seconds of game time in a month: two minutes at normal speed. */
export const MONTH = 120;
export const DAYS_PER_MONTH = 30;
export const SPEEDS = [1, 3, 10] as const;
export type Speed = (typeof SPEEDS)[number];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The game starts in March. */
const FIRST_MONTH = 2;

/** Game time. The camera, wind and controls stay on real time. */
export const Clock = {
    create: () => ({
        /** seconds of game time since the start */
        elapsed: 0,
        speed: 1 as Speed,
        paused: false,
    }),
};

/** Seconds of game time this frame stands for: 0 while paused. */
export function gameDelta(world: World): number {
    const { paused, speed } = world.resource(Clock);
    return paused ? 0 : Math.min(world.time.deltaTime, 0.1) * speed;
}

/** "14 March, year 1" */
export function dateText(elapsed: number): string {
    const month = Math.floor(elapsed / MONTH) + FIRST_MONTH;
    const day = Math.floor(((elapsed % MONTH) / MONTH) * DAYS_PER_MONTH) + 1;
    return `${day} ${MONTHS[month % 12]}, year ${Math.floor(month / 12) + 1}`;
}

/** "3 months", "2.5 months", or days for less than a month. */
export function durationText(months: number): string {
    if (months <= 0) return "at once";
    if (months < 0.95) {
        const days = Math.max(1, Math.round(months * DAYS_PER_MONTH));
        return `${days} day${days === 1 ? "" : "s"}`;
    }
    const rounded = Math.round(months * 2) / 2;
    return `${rounded} month${rounded === 1 ? "" : "s"}`;
}

export const ClockPlugin: Plugin = {
    name: "Clock",
    systems: [
        {
            name: "Clock/Tick",
            update(world) {
                world.resource(Clock).elapsed += gameDelta(world);
            },
        },
    ],
};
