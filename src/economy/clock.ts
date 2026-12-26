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
        /** seconds of game time this frame stands for */
        delta: 0,
    }),
};

/** Seconds of game time this frame stands for: 0 while paused. */
export function gameDelta(world: World): number {
    return world.resource(Clock).delta;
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
                clock.delta = (clock.paused ? 0 : Math.min(world.time.deltaTime, 0.1) * clock.speed + clock.skip) + ahead;
                clock.skip = 0;
                clock.ahead -= ahead;
                clock.elapsed += clock.delta;
            },
        },
    ],
};
