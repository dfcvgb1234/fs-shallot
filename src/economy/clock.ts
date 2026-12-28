import type { Plugin, World } from "@dylanebert/shallot";

/** Seconds of game time in a month: a quarter of an hour at normal speed. */
export const MONTH = 900;
export const DAYS_PER_MONTH = 30;
export const SPEEDS = [1, 3, 10, 30] as const;
export type Speed = (typeof SPEEDS)[number];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** The game starts in February. */
const FIRST_MONTH = 1;

/** A date as months since 1 January of year 1, with the part of the month gone: 3.5 is 16 April, year 1. */
export type Calendar = number;

/** Most seconds of game time a frame goes ahead, so that machines still drive every meter of it. */
const AHEAD_PER_FRAME = 10;

/** Seconds of game time in a tick. Time passes in whole ones only, so that the same game goes the same way however fast it is drawn. */
export const DRIVE_STEP = 0.1;
/** Seconds the real speed is averaged over, and the longest frame that counts for it: a longer one is a page that was out of sight. */
const PACE_OVER = 1;
const PACE_FRAME = 5;

/** Game time. The camera, wind and controls stay on real time. */
export const Clock = {
    create: () => ({
        /** seconds of game time since the start */
        elapsed: 0,
        speed: 1 as Speed,
        paused: false,
        /** seconds of game time the next frame passes on top of its own, for checks that wait for months */
        skip: 0,
        /** seconds of game time still to be gone through at speed, even while paused */
        ahead: 0,
        /** seconds of game time this frame stands for: whole ticks, and often none at all */
        delta: 0,
        /** seconds of game time that have passed on the way to the next tick */
        rest: 0,
        /** whether time goes on, also in a frame without a tick */
        running: false,
        /** most milliseconds of a frame that driving gets: beyond that the clock goes slower than its `speed`. The game sets it; checks go without, so that they don't hang on the computer. */
        budget: Infinity,
        /** milliseconds that one step of driving takes, smoothed; 0 before the first */
        stepCost: 0,
        /** how fast time really goes, over the last second or so, and what that is being worked out from */
        pace: { real: 1, speed: 1, time: 0, passed: 0 },
    }),
};

/** Seconds of game time this frame stands for: 0 while paused, and in a frame that no tick falls in (see `running`). */
export function gameDelta(world: World): number {
    return world.resource(Clock).delta;
}

/** Seconds of game time for what is drawn: it goes on evenly between the ticks. */
export function shownTime(world: World): number {
    const { elapsed, rest } = world.resource(Clock);
    return elapsed + rest;
}

/** Seconds of game time for a frame of so many seconds: as many steps of driving as the computer has time for, but never slower than normal speed. */
export function frameTime({ speed, budget, stepCost }: { speed: number; budget: number; stepCost: number }, seconds: number): number {
    const steps = stepCost > 0 ? Math.max(1, Math.floor(budget / stepCost)) : Infinity;
    return Math.min(seconds * speed, Math.max(seconds, steps * DRIVE_STEP));
}

/** What a step of driving costs, with that of one more frame. It rises slowly and falls fast, so that one route that is hard to find, or the first frame, doesn't hold the clock back. */
export function smoothCost(known: number, latest: number): number {
    if (!known) return latest;
    return latest > known ? known + (Math.min(latest, 3 * known) - known) * 0.1 : known + (latest - known) * 0.3;
}

/** How fast time really goes, to the nearest whole number: less than the clock's `speed` when the computer can't keep up. */
export function realSpeed(world: World): number {
    const { speed, pace } = world.resource(Clock);
    return pace.speed === speed ? Math.min(speed, Math.max(1, Math.round(pace.real))) : speed;
}

/** Keep count of how fast time really goes. */
function keepPace(world: World, passed: number): void {
    const { paused, speed, pace } = world.resource(Clock);
    if (paused || pace.speed !== speed) return void Object.assign(pace, { real: speed, speed, time: 0, passed: 0 });
    const seconds = world.time.rawDeltaTime;
    if (seconds > PACE_FRAME) return;
    pace.time += seconds;
    pace.passed += passed;
    if (pace.time >= PACE_OVER) Object.assign(pace, { real: pace.passed / pace.time, time: 0, passed: 0 });
}

export const calendarAt = (elapsed: number): Calendar => elapsed / MONTH + FIRST_MONTH;

/** Today's date. */
export const today = (world: World): Calendar => calendarAt(world.resource(Clock).elapsed);

/** The first start of a month of the year (0 = January) at or after a date. */
export const nextMonth = (from: Calendar, month: number): Calendar => month + 12 * Math.ceil((from - month) / 12);

/** The months from the first to the last of a pair, by name, e.g. "March or April". */
export function monthNames([from, to]: readonly [number, number], join = " to ", short = false): string {
    const name = (month: number) => (short ? MONTHS[month]!.slice(0, 3) : MONTHS[month]!);
    return from === to ? name(from) : `${name(from)}${join}${name(to)}`;
}

/** "July", with the year unless it is this one. */
export function monthText(date: Calendar, now: Calendar): string {
    const [month, year] = [Math.floor(date) % 12, Math.floor(date / 12)];
    return `${MONTHS[month]}${year === Math.floor(now / 12) ? "" : `, year ${year + 1}`}`;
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
                const clock = world.resource(Clock);
                const ahead = Math.min(clock.ahead, AHEAD_PER_FRAME);
                const own = clock.paused ? 0 : frameTime(clock, Math.min(world.time.deltaTime, 0.1));
                keepPace(world, own);
                const passed = own + (clock.paused ? 0 : clock.skip) + ahead;
                clock.skip = 0;
                clock.ahead -= ahead;
                clock.running = passed > 0;
                // A hair more, so that ten frames of 0.01 seconds are a tick.
                const ticks = Math.floor((clock.rest + passed) / DRIVE_STEP + 1e-6);
                clock.rest = Math.max(0, clock.rest + passed - ticks * DRIVE_STEP);
                clock.delta = ticks * DRIVE_STEP;
                // Rounded, or a year of tenths would not add up to one.
                clock.elapsed = Math.round((clock.elapsed + clock.delta) * 1e6) / 1e6;
            },
        },
    ],
};
