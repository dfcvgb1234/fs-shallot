import { type Calendar, monthNames, nextMonth } from "../economy/clock";
import type { WeatherLosses } from "../weather/loss";

/** What a combine cuts, and silos, haulers and markets handle. */
export type Grain = "wheat" | "rye" | "barley" | "oats" | "maize";
/** Anything a field can grow. */
export type Crop = Grain;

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
    harvest: readonly [number, number];
    /** liters a square meter yields on well-suited, fertile ground */
    yield: number;
    /** euros 1,000 L sell for on average */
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
};

/** Every crop, in the order the shaders number them: a new one goes last, as ./grain-material knows the grains by number. */
export const CROPS = Object.keys(CROP_TYPES) as Crop[];
export const GRAINS: readonly Grain[] = ["wheat", "rye", "barley", "oats", "maize"];
export const isGrain = (name: string): name is Grain => (GRAINS as readonly string[]).includes(name);

/** Kilograms of straw a combine leaves for each liter of a crop's grain: about 4 t from a good hectare. Maize leaves none worth baling. */
export const strawOf = (crop: Grain): number => (crop === "maize" ? 0 : 0.4);

/** Months over which a crop left standing after its harvest months is lost. */
export const SPOIL_MONTHS = 2;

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
}

const inWindow = ([from, to]: readonly [number, number], month: number) => month >= from && month <= to;

/** Whether a crop may be sown at a date. */
export const sowable = (crop: Crop, now: Calendar) => inWindow(CROP_TYPES[crop].sow, Math.floor(now) % 12);

/** "March or April" */
export const sowMonths = (crop: Crop) => monthNames(CROP_TYPES[crop].sow, " or ");
export const harvestMonths = (crop: Crop) => monthNames(CROP_TYPES[crop].harvest, " or ");

/** A crop sown at a date: ripe at the start of its next harvest months. */
export function sowing(crop: Crop, now: Calendar, liters: number, weeds = 0): Growth {
    const [from, to] = CROP_TYPES[crop].harvest;
    const ripe = nextMonth(now + 1, from);
    return { sown: now, ripe, spoils: ripe + to - from + 1, yield: liters, drilled: true, kept: null, weeds, sprayed: null };
}

/** A crop standing ripe, which keeps for good. */
export function standingRipe(crop: Crop, now: Calendar): Growth {
    return { sown: now, ripe: now, spoils: Infinity, yield: CROP_TYPES[crop].yield, drilled: false, kept: null, weeds: 0, sprayed: null };
}

/** Share of a crop's yield there is at a date: all of it until its harvest months are over, then less and less. */
export function shareLeft(growth: Growth, now: Calendar): number {
    return growth.kept ?? Math.max(0, Math.min(1, 1 - (now - growth.spoils) / SPOIL_MONTHS));
}

const ramp = (from: number, to: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - from) / Math.max(1e-6, to - from)));
    return t * t * (3 - 2 * t);
};

/** Share of its height a crop has over winter. */
const WINTER_HEIGHT = 0.13;

/** When a crop starts to grow in earnest: what is sown in autumn sprouts, and waits for March. */
export function growsFrom({ sown, ripe }: Growth): { from: Calendar; winter: boolean } {
    const spring = nextMonth(sown, 2);
    const winter = spring < ripe - 2 && ((Math.floor(sown) % 12) + 12) % 12 >= 7;
    return { from: winter ? spring : sown + 0.15, winter };
}

/** What a crop looks like at a date: its height, how golden it is, and how far gone, each 0 to 1. */
export function lookAt(growth: Growth, now: Calendar): { height: number; ripeness: number; spoiled: number } {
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
    if (now >= growth.spoils) return "Overripe";
    const { height, ripeness } = lookAt(growth, now);
    if (ripeness >= 1) return "Ripe";
    if (ripeness > 0.15) return "Ripening";
    if (height < 0.02) return "Sown";
    return height < 0.25 ? "Sprouting" : "Growing";
}

/** Share of its best yield a crop gives on soil that suits it so well (0 to 1) and is this fertile (0 to 100). */
export function soilYield(suitability: number, fertility: number): number {
    return 0.4 + 0.6 * suitability * Math.min(1, fertility / 65);
}
