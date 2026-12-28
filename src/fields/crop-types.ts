import { type Calendar, monthNames, nextMonth } from "../economy/clock";
import type { WeatherLosses } from "../weather/loss";

/** What a combine cuts, and silos, haulers and markets handle. */
export type Grain = "wheat" | "rye" | "barley" | "oats" | "maize";
/** Anything a field can grow. */
export type Crop = Grain | "grass";

type Rgb = readonly [number, number, number];

export interface CropType {
    /** the crop as sown, e.g. "Winter wheat" */
    name: string;
    /** what `suitability` in ../terrain/soil calls it */
    soil: string;
    /** its grain, or what else it gives, in the middle of a sentence */
    grain: string;
    /** first and last month it may be sown in and is harvested in, 0 = January */
    sow: readonly [number, number];
    /** other months it may be sown in as well, later in the year */
    sowLate?: readonly [number, number];
    harvest: readonly [number, number];
    /** liters a square meter yields on well-suited, fertile ground; of grass kilograms of hay, in one full cut */
    yield: number;
    /** euros 1,000 L, or kg, sell for on average */
    price: number;
    /** euros of seed for a square meter */
    seed: number;
    /** meters it stands when grown */
    height: number;
    /** linear colors of the ripe ears and stalks, of the crop from afar, and of the grain (sRGB) */
    ear: Rgb;
    straw: Rgb;
    distant: Rgb;
    kernels: [number, number, number];
}

export const CROP_TYPES: Record<Crop, CropType> = {
    wheat: {
        name: "Winter wheat", soil: "Wheat", grain: "wheat", sow: [8, 9], harvest: [7, 8], yield: 1, price: 1500, seed: 0.09, height: 1,
        ear: [0.64, 0.35, 0.045], straw: [0.36, 0.2, 0.031], distant: [0.45, 0.245, 0.036], kernels: [0.86, 0.64, 0.26],
    },
    rye: {
        name: "Rye", soil: "Rye", grain: "rye", sow: [8, 9], harvest: [6, 7], yield: 0.85, price: 1250, seed: 0.06, height: 1.45,
        ear: [0.43, 0.31, 0.12], straw: [0.33, 0.24, 0.085], distant: [0.36, 0.26, 0.095], kernels: [0.62, 0.52, 0.34],
    },
    barley: {
        name: "Barley", soil: "Barley", grain: "barley", sow: [2, 3], harvest: [6, 7], yield: 0.9, price: 1300, seed: 0.07, height: 0.82,
        ear: [0.72, 0.5, 0.16], straw: [0.5, 0.35, 0.1], distant: [0.58, 0.41, 0.13], kernels: [0.9, 0.76, 0.46],
    },
    oats: {
        name: "Oats", soil: "Oats", grain: "oats", sow: [2, 3], harvest: [7, 8], yield: 0.95, price: 1050, seed: 0.05, height: 1.1,
        ear: [0.62, 0.52, 0.27], straw: [0.42, 0.36, 0.14], distant: [0.5, 0.42, 0.19], kernels: [0.88, 0.82, 0.64],
    },
    maize: {
        name: "Maize", soil: "Maize", grain: "maize", sow: [3, 4], harvest: [9, 10], yield: 1.2, price: 1200, seed: 0.13, height: 2.4,
        ear: [0.75, 0.4, 0.02], straw: [0.38, 0.25, 0.09], distant: [0.31, 0.2, 0.07], kernels: [0.96, 0.7, 0.1],
    },
    // It never ripens: it is cut green, and stands again (see `Sward`).
    grass: {
        name: "Grass", soil: "Grass", grain: "grass", sow: [2, 3], sowLate: [7, 8], harvest: [4, 8], yield: 0.4, price: 750, seed: 0.05, height: 0.55,
        ear: [0.13, 0.19, 0.055], straw: [0.09, 0.17, 0.035], distant: [0.066, 0.165, 0.024], kernels: [0.72, 0.68, 0.42],
    },
};

/** Every crop, in the order the shaders number them: a new one goes last, as ./grain-material knows the grains by number. */
export const CROPS = Object.keys(CROP_TYPES) as Crop[];
export const GRAINS: readonly Grain[] = ["wheat", "rye", "barley", "oats", "maize"];
export const isGrain = (name: string): name is Grain => (GRAINS as readonly string[]).includes(name);

/** Kilograms of straw a combine leaves for each liter of a crop's grain: about 4 t from a good hectare. Maize leaves none worth baling. */
export const strawOf = (crop: Grain): number => (crop === "maize" ? 0 : 0.4);

/** Months over which a crop left standing after its harvest months is lost. */
export const SPOIL_MONTHS = 2;

/** Of grass, which stays when it is cut: the months from when a year it grows, to when, and until when it can be cut. */
const [GRASS_FROM, GRASS_TO, LAST_CUT] = [2.6, 10, 9];
/** Months from sowing until it covers the ground, and of growing until it can be cut and until that gives a full cut. */
const TAKES_ROOT = 0.8;
const CUT_AFTER = 1.6;
const FULL_AFTER = 2;
/** Months of growing after which it is old, and gives poorer hay, until it is as poor as it gets. */
const OLD_AFTER = 3;
const POOREST_AFTER = 5;
const POOREST = 0.75;
/** Share of its height it has just after a cut, and over winter. */
const SHORT = 0.15;

/** What there is to know of grass besides: it never dies, and is ready again some time after each cut. */
export interface Sward {
    /** when it took root or was last cut; -Infinity for grass that is ready whatever the season */
    since: Calendar;
    /** when its season in a rotation is over, for the next crop to follow */
    until: Calendar;
}

/** What grows on a field, as dates. How far it is follows from them, so nothing has to run while it grows. */
export interface Growth {
    /** calendar months (see `calendar`) it was sown at, is ripe from, and starts to spoil at */
    sown: Calendar;
    ripe: Calendar;
    spoils: Calendar;
    /** liters a square meter gives at harvest time */
    yield: number;
    /** sown by a drill, cell by cell, rather than all over the field at once */
    drilled: boolean;
    /** share of the yield left when the harvest began, which it keeps from then on */
    kept: number | null;
    /** how weedy it gets if nothing is done, 0 to 1, and when it was sprayed against that (see ./weeds) */
    weeds: number;
    sprayed: Calendar | null;
    /** shares of the yield the weather has taken so far, by cause, once it has taken any (see ../weather/loss) */
    weather?: WeatherLosses;
    /** for grass alone: `ripe` is then when it can next be cut */
    sward?: Sward;
}

const inWindow = ([from, to]: readonly [number, number], month: number) => month >= from && month <= to;

/** Whether a crop may be sown at a date. */
export const sowable = (crop: Crop, now: Calendar) => sowWindows(crop).some((window) => inWindow(window, Math.floor(now) % 12));

/** The months a crop may be sown in: one stretch of them, or two. */
export const sowWindows = (crop: Crop) => [CROP_TYPES[crop].sow, CROP_TYPES[crop].sowLate].filter((window) => window !== undefined);
/** "March or April" */
export const sowMonths = (crop: Crop) => sowWindows(crop).map((window) => monthNames(window, " or ")).join(", or ");
export const harvestMonths = (crop: Crop) => monthNames(CROP_TYPES[crop].harvest, crop === "grass" ? " to " : " or ");

/** "Sow Mar–Apr · harvest Jul–Aug" */
export const cropMonths = (crop: Crop) =>
    `Sow ${sowWindows(crop).map((window) => monthNames(window, "–", true)).join(" or ")} · ${crop === "grass" ? "cut" : "harvest"} ${monthNames(CROP_TYPES[crop].harvest, "–", true)}`;

/** The first of `month` that is over at a date, this year's or last year's. */
const lastMonth = (now: Calendar, month: number): Calendar => month + 12 * Math.floor((now - month) / 12);

/** When grass that took root or was cut at a date can be cut next: this year if it still has the time for it, or else the next. */
export function nextCut(since: Calendar): Calendar {
    const spring = lastMonth(since, GRASS_FROM);
    const ready = Math.max(since, spring) + CUT_AFTER;
    return ready < spring - GRASS_FROM + LAST_CUT ? ready : spring + 12 + CUT_AFTER;
}

/** When the season is over that a cut falls in. */
export const seasonEnd = (cut: Calendar): Calendar => nextMonth(cut, LAST_CUT);

/** Months grass has grown since it was cut or its spring began, by the time it is cut. */
const grownFor = ({ ripe }: Growth, now: Calendar) => now - (ripe - CUT_AFTER);

/** Share of a full cut that grass gives at a date, or gives once it can be cut: more for a while, and then its hay is poorer. */
function cutShare(growth: Growth, now: Calendar): number {
    if (growth.sward!.since === -Infinity) return 1;
    const months = grownFor(growth, Math.max(now, growth.ripe));
    return Math.min(1, months / FULL_AFTER) - (1 - POOREST) * Math.max(0, Math.min(1, (months - OLD_AFTER) / (POOREST_AFTER - OLD_AFTER)));
}

/** Whether grass doesn't grow at a date: in winter, or before it has taken root. */
export const dormant = ({ sward }: Growth, now: Calendar): boolean => sward !== undefined && sward.since !== -Infinity && (now < sward.since || now >= lastMonth(now, GRASS_FROM) - GRASS_FROM + GRASS_TO);

/** How high grass stands at a date, 0 to 1. */
function swardHeight({ sown, sward }: Growth, now: Calendar): number {
    const { since } = sward!;
    if (since === -Infinity) return 1;
    if (now < since) return SHORT * ramp(sown + 0.15, since, now);
    const spring = lastMonth(now, GRASS_FROM);
    const autumn = spring - GRASS_FROM + GRASS_TO;
    const months = Math.max(0, Math.min(now, autumn) - Math.max(since, spring));
    // What stood in autumn lies down by the new year.
    return SHORT + (1 - SHORT) * ramp(0, FULL_AFTER, months) * (1 - ramp(autumn, autumn + 3, now));
}

/** Grass that was cut at a date, growing again from there. What the weather did is over, and half of the weeds went with the cut. */
export function regrown(growth: Growth, now: Calendar): Growth {
    const { until } = growth.sward!;
    return { ...growth, ripe: nextCut(now), kept: null, weeds: growth.weeds / 2, weather: undefined, sward: { since: now, until } };
}

/** A crop sown at a date: ripe at the start of its next harvest months. */
export function sowing(crop: Crop, now: Calendar, liters: number, weeds = 0): Growth {
    if (crop === "grass") {
        const since = now + TAKES_ROOT;
        const cut = nextCut(since);
        return { sown: now, ripe: cut, spoils: Infinity, yield: liters, drilled: true, kept: null, weeds, sprayed: null, sward: { since, until: seasonEnd(cut) } };
    }
    const [from, to] = CROP_TYPES[crop].harvest;
    const ripe = nextMonth(now + 1, from);
    return { sown: now, ripe, spoils: ripe + to - from + 1, yield: liters, drilled: true, kept: null, weeds, sprayed: null };
}

/** A crop standing ripe, which keeps for good. */
export function standingRipe(crop: Crop, now: Calendar): Growth {
    return { sown: now, ripe: now, spoils: Infinity, yield: CROP_TYPES[crop].yield, drilled: false, kept: null, weeds: 0, sprayed: null, ...(crop === "grass" && { sward: { since: -Infinity, until: seasonEnd(now) } }) };
}

/** Share of a crop's yield there is at a date: all of it until its harvest months are over, then less and less. Of grass, what a cut gives. */
export function shareLeft(growth: Growth, now: Calendar): number {
    if (growth.sward) return growth.kept ?? cutShare(growth, now);
    return growth.kept ?? Math.max(0, Math.min(1, 1 - (now - growth.spoils) / SPOIL_MONTHS));
}

const ramp = (from: number, to: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - from) / Math.max(1e-6, to - from)));
    return t * t * (3 - 2 * t);
};

/** Share of its height a crop has over winter. */
const WINTER_HEIGHT = 0.13;

/** When a crop starts to grow in earnest: what is sown in autumn sprouts, and waits for March. */
export function growsFrom({ sown, ripe, sward }: Growth): { from: Calendar; winter: boolean } {
    if (sward) return { from: ripe - CUT_AFTER, winter: false };
    const spring = nextMonth(sown, 2);
    const winter = spring < ripe - 2 && ((Math.floor(sown) % 12) + 12) % 12 >= 7;
    return { from: winter ? spring : sown + 0.15, winter };
}

/** What a crop looks like at a date: its height, how golden it is, and how far gone, each 0 to 1. */
export function lookAt(growth: Growth, now: Calendar): { height: number; ripeness: number; spoiled: number } {
    if (growth.sward) return { height: swardHeight(growth, now), ripeness: 0, spoiled: 0 };
    if (now >= growth.ripe) return { height: 1, ripeness: 1, spoiled: 1 - shareLeft({ ...growth, kept: null }, now) };
    const { sown, ripe } = growth;
    const grown = ripe - 1.1;
    const { from, winter } = growsFrom(growth);
    const height = winter
        ? WINTER_HEIGHT * ramp(sown + 0.2, sown + 1.4, now) + (1 - WINTER_HEIGHT) * ramp(from, grown, now)
        : ramp(from, grown, now);
    return { height, ripeness: ramp(ripe - 1.3, ripe, now), spoiled: 0 };
}

/** Where growing is, for the player. */
export function stageText(growth: Growth, now: Calendar): string {
    if (growth.sward) return swardText(growth, now);
    if (now >= growth.spoils) return "Overripe";
    const { height, ripeness } = lookAt(growth, now);
    if (ripeness >= 1) return "Ripe";
    if (ripeness > 0.15) return "Ripening";
    if (height < 0.02) return "Sown";
    return height < 0.25 ? "Sprouting" : "Growing";
}

function swardText(growth: Growth, now: Calendar): string {
    if (now >= growth.ripe) return grownFor(growth, now) > OLD_AFTER && growth.sward!.since !== -Infinity ? "Old, cut it soon" : "Ready to cut";
    const { height } = lookAt(growth, now);
    if (now < growth.sward!.since) return height < 0.02 ? "Sown" : "Sprouting";
    return dormant(growth, now) ? "Resting until spring" : "Growing";
}

/** Share of its best yield a crop gives on soil that suits it so well (0 to 1) and is this fertile (0 to 100). */
export function soilYield(suitability: number, fertility: number): number {
    return 0.4 + 0.6 * suitability * Math.min(1, fertility / 65);
}
