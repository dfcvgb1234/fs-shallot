import type { World } from "@dylanebert/shallot";
import { type Calendar, calendarAt, DAYS_PER_MONTH, dateText, MONTH, today } from "../economy/clock";
import { type Field, ownFields } from "../fields";
import { Vehicles, WaterTanker } from "../vehicles";
import { exposed, flattens, HARD_FROST, SNOW_COVER, wintering } from "./loss";
import { needsWater, snowAhead } from "./moisture";
import { type Day, isWet, randomFor, type WeatherKind, wetShare } from "./spells";
import { seedOf, thisDay, weatherOn } from "./state";

/** The weather report: what is known for sure of the days ahead, and what is only likely. */

/** Days ahead that are told, and how many of those for sure. */
export const DAYS_TOLD = 7;
export const DAYS_SURE = 3;

export interface Outlook {
    day: Day;
    /** days from today */
    ahead: number;
    sure: boolean;
    /** what to show; for a day that isn't sure, what is likeliest */
    kind: WeatherKind;
    temperature: number;
    /** mm, for a sure day */
    rain: number;
    /** how likely rain or snow is, 0 to 1 */
    chance: number;
}

/** A number from a gamma distribution (Marsaglia and Tsang). */
function gamma(shape: number, random: () => number): number {
    if (shape < 1) return gamma(shape + 1, random) * Math.max(1e-12, random()) ** (1 / shape);
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
        const x = Math.sqrt(-2 * Math.log(Math.max(1e-12, random()))) * Math.cos(2 * Math.PI * random());
        const v = (1 + c * x) ** 3;
        if (v > 0 && Math.log(Math.max(1e-12, random())) < 0.5 * x * x + d - d * v + d * Math.log(v)) return d * v;
    }
}

/**
 * How likely rain is said to be on a day that turns out wet or not. It is honest: of all the days said to have 60%,
 * six in ten are wet. The further ahead, the closer it stays to what the month usually has.
 */
export function rainChance(seed: number, day: Day, ahead: number, wet: boolean): number {
    const usual = wetShare(Math.floor(day / DAYS_PER_MONTH));
    const vague = 1 + (ahead - DAYS_SURE);
    // The same luck for a day however far off it is, so that what is said of it settles rather than jumps.
    const a = gamma(usual * vague + (wet ? 1 : 0), randomFor(seed, day, 6));
    const b = gamma((1 - usual) * vague + (wet ? 0 : 1), randomFor(seed, day, 7));
    return a / (a + b);
}

export function outlook(world: World, day: Day): Outlook {
    const ahead = day - thisDay(world);
    const { kind, rain, temperature } = weatherOn(world, day);
    if (ahead <= DAYS_SURE) return { day, ahead, sure: true, kind, rain, temperature, chance: isWet(kind) ? 1 : 0 };
    const { seed } = seedOf(world);
    const chance = rainChance(seed, day, ahead, isWet(kind));
    const guess = Math.round(temperature + (randomFor(seed, day, 8)() - 0.5) * 2 * (ahead - DAYS_SURE + 1));
    // Only from what is said, or the picture would give it away.
    const likely = chance >= 0.5 ? (guess <= 0 ? "snow" : "rain") : guess <= HARD_FROST ? "frost" : chance >= 0.25 ? "cloudy" : "clear";
    return { day, ahead, sure: false, kind: likely, rain: 0, temperature: guess, chance };
}

/** Today and the days ahead that are told. */
export const forecast = (world: World): Outlook[] => Array.from({ length: DAYS_TOLD + 1 }, (_, i) => outlook(world, thisDay(world) + i));

/** "14 March" */
export const dayText = (day: Day): string => dateText((day / DAYS_PER_MONTH - calendarAt(0)) * MONTH + 1).split(",")[0]!;

const inDays = (ahead: number) => (ahead === 0 ? "today" : ahead === 1 ? "tomorrow" : `in ${ahead} days`);
const count = (n: number) => `${n} field${n === 1 ? "" : "s"}`;
const are = (n: number) => (n === 1 ? "is" : "are");

/** What the days that are sure mean for the farm, the most pressing first. */
export function warnings(world: World): string[] {
    const now = today(world);
    const days = forecast(world).filter((d) => d.sure);
    const crops = ownFields(world).filter((field) => field.growth && field.bareSince === null && field.growth.kept === null);
    const later = (day: Day): Calendar => Math.max(now, day / DAYS_PER_MONTH);
    const out: string[] = [];
    const tell = (n: number, text: string) => n > 0 && out.push(text);

    const ripe = (day: Day) => crops.filter((f) => f.growth!.ripe <= later(day)).length;
    const wetToday = isWet(days[0]!.kind);
    if (wetToday) {
        const dry = days.find((d) => !isWet(d.kind));
        const n = ripe(dry?.day ?? days[0]!.day);
        tell(n, `${dry ? `Dry ${dry.ahead === 1 ? "from tomorrow" : `in ${dry.ahead} days`}` : `Wet until ${dayText(days.at(-1)!.day)} at least`}: ${count(n)} ${are(n)} ripe`);
    } else {
        const wet = days.find((d) => isWet(d.kind));
        const n = wet ? ripe(wet.day) : 0;
        if (wet) tell(n, `${{ rain: "Rain", storm: "Storm", snow: "Snow" }[wet.kind as "rain"]} ${inDays(wet.ahead)}: ${count(n)} ${are(n)} ripe`);
    }
    const storm = days.find((d) => d.kind === "storm");
    const tall = storm ? crops.filter((f) => exposed(f.growth!, now) && flattens(f.growth!, later(storm.day))).length : 0;
    if (storm) tell(tall, `Storm ${inDays(storm.ahead)}: it can flatten the tall crop on ${count(tall)}`);
    const frost = days.find((d) => d.temperature <= HARD_FROST && snowAhead(world, d.day) < SNOW_COVER);
    const bare = frost ? crops.filter((f) => exposed(f.growth!, now) && wintering(f.growth!, later(frost.day))).length : 0;
    if (frost) tell(bare, `Hard frost ${inDays(frost.ahead)}: ${count(bare)} of winter crops without snow to shield ${bare === 1 ? "it" : "them"}`);
    const thirsty = crops.filter((f: Field) => needsWater(world, f)).length;
    if (!days.some((d) => d.rain > 0)) tell(thirsty, `Dry until ${dayText(days.at(-1)!.day)} at least: ${count(thirsty)} ${thirsty === 1 ? "needs" : "need"} water. ${world.resource(Vehicles).list.some((v) => v instanceof WaterTanker) ? "Send the water tanker" : "Buy a water tanker in the shop, or build a sprinkler beside a field"}`);
    return out;
}
