import { expect, test } from "bun:test";
import { AudioPlugin, createApp, registerClip, Sound, type World } from "@dylanebert/shallot";
import tgpu from "typegpu";
import { Console, execute } from "../console";
import { registerCommands } from "../console/commands";
import { Clock, MONTH, today } from "../economy/clock";
import { Harvest, harvestProblem, HarvestWork, mindTheRain } from "../fields/harvest";
import { createField, type Crop, CROP_TYPES, type Field, Fields, lookAt, plant, sowing, standingRipe, statsFor } from "../fields";
import { PASS, PASS_RATE } from "../fields/irrigation";
import { WATER_PRICE } from "../economy/prices";
import { seasonShown, Scenery } from "../seasons";
import { RtsCamera } from "../rts-camera";
import { RainSound, rainNoise, rainVolume, updateRain } from "../sound/rain";
import { DEFAULT_SETTINGS, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { CombineHarvester, GrainHeader, UtilityTractor, type Vehicle, Vehicles } from "../vehicles";
import { lentDrivers } from "../workers";
import {
    addLosses, dayLosses, DAYS_SURE, DAYS_TOLD, DRY, dayText, dayWeather, exposed, flattens, forecast, isWet, MOST_LOST, moistureOf, moistureState, needsWater, outlook, rainChance,
    setWeather, spellAt, tooWetToCut, warnings, water, Weather, type WeatherKind, weatherLoss, weatherNow, weatherOn, weatherStep, wetProblem, withoutWeather, yearRain,
} from ".";
import { blend, FallMaterial, streakMesh, WEATHER_LOOKS, WeatherLook, WeatherLookPlugin } from "./look";
import { lieSnow, soak, soilWater } from "./soil-water";
import { connect } from "../protocol";
import { inProcess } from "../sim/serve";

const SEED = 21;
/** A world of flat ground with weather, and nothing going on by itself. */
async function withWeather(check: (world: World) => void | Promise<void>, seed = SEED) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        world.resource(Terrain).map = { settings: { ...DEFAULT_SETTINGS, size: 1024, seed }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), waterDistance: new Float32Array(RESOLUTION * RESOLUTION).fill(300), min: 5, max: 5 } as unknown as Heightmap;
        world.resource(Weather).on = true;
        connect(world, inProcess(world));
        await check(world);
    } finally {
        app.dispose();
    }
}
const square = (world: World, x = 0, owner = 0) => createField(world, [[x, 0], [x + 100, 0], [x + 100, 100], [x, 100]], { owner });
/** Let months pass in steps of so many seconds. */
function pass(world: World, months: number, seconds: number): void {
    const clock = world.resource(Clock);
    const end = clock.elapsed + months * MONTH;
    while (clock.elapsed < end - 1e-6) {
        clock.elapsed = Math.min(end, clock.elapsed + seconds);
        weatherStep(world);
    }
}
const to = (world: World, month: number) => (world.resource(Clock).elapsed += (month - today(world)) * MONTH);
const machine = <V extends Vehicle>(world: World, vehicle: V): V => {
    const { list } = world.resource(Vehicles);
    list.push(Object.assign(vehicle, { id: list.length + 1, task: "Harvesting", home: { parking: 0, bay: 0 } }));
    return vehicle;
};

test("the soil and the crop come out the same however fast the game runs", async () => {
    const results: unknown[] = [];
    // About 1x, 30x and a skip.
    for (const seconds of [0.4, 13, 700])
        await withWeather((world) => {
            to(world, 9.2);
            const field = square(world);
            plant(world, field.id, "wheat", sowing("wheat", today(world), 1));
            weatherStep(world);
            pass(world, 7, seconds);
            results.push([moistureOf(world, field), { ...field.growth!.weather }, world.resource(Weather).snow]);
        });
    expect(results[1]).toEqual(results[0]);
    expect(results[2]).toEqual(results[0]);
});

test("a field starts as wet as its soil is, rain fills it, and dry weather empties it, faster under a crop", () =>
    withWeather((world) => {
        to(world, 5);
        const [bare, grown, neighbour] = [square(world), square(world, 200), square(world, 400, 1)];
        plant(world, grown.id, "wheat", { ...sowing("wheat", today(world) - 8, 1), spoils: 100 });
        const start = moistureOf(world, bare)!;
        expect(start).toBeCloseTo(Math.max(0.1, Math.min(0.9, statsFor(world, bare.id)!.soil!.moisture)), 6);
        expect(moistureOf(world, neighbour)).toBeNull();
        setWeather(world, "rain");
        weatherStep(world);
        pass(world, 0.2, 5);
        const wet = moistureOf(world, bare)!;
        expect(wet).toBeGreaterThan(start);
        setWeather(world, "clear");
        pass(world, 0.4, 5);
        expect(moistureOf(world, bare)!).toBeLessThan(wet);
        expect(moistureOf(world, grown)!).toBeLessThan(moistureOf(world, bare)!);
        pass(world, 0.6, 5);
        expect(moistureState(moistureOf(world, grown)!)).toBe("dry");
        expect(needsWater(world, grown)).toBe(true);
        expect(needsWater(world, bare)).toBe(false);
    }));

test("watering is one call, for a whole field or a share of it", () =>
    withWeather((world) => {
        const field = square(world);
        const before = moistureOf(world, field)!;
        const half = water(world, field, 10, 0.5)! - before;
        expect(half).toBeGreaterThan(0);
        expect(water(world, field, 10)! - before - half).toBeCloseTo(2 * half, 6);
        expect(water(world, field, 10_000)).toBe(1);
        expect(water(world, square(world, 200, 1), 10)).toBeNull();
        withoutWeather(world);
        expect(water(world, field, 10)).toBeNull();
    }));

test("sand dries out faster than clay, and drained soil sheds a flood faster", () => {
    const base = { sand: 40, silt: 35, clay: 25, ph: 6.5, organic: 2.5, moisture: 0.3, drainage: 0.5 };
    const after = (soil: typeof base, level: number, kind: WeatherKind) => {
        for (let i = 0; i < 40; i++) level = soak(level, soilWater(soil), { kind, rain: 0, temperature: 20 }, 1, 0, 0.25);
        return level;
    };
    expect(after({ ...base, sand: 75, silt: 15, clay: 10 }, 0.6, "clear")).toBeLessThan(after({ ...base, sand: 20, clay: 45 }, 0.6, "clear"));
    expect(after({ ...base, drainage: 0.9 }, 1, "cloudy")).toBeLessThan(after({ ...base, drainage: 0.1 }, 1, "cloudy"));
});

test("snow lies until it thaws, and only then wets the soil", () => {
    const fell = lieSnow(0, { kind: "snow", rain: 5, temperature: -2 }, 1);
    expect(fell).toEqual({ snow: 5, melts: 0 });
    expect(lieSnow(5, { kind: "frost", rain: 0, temperature: -8 }, 1).snow).toBe(5);
    const thaw = lieSnow(5, { kind: "cloudy", rain: 0, temperature: 2 }, 1);
    expect(thaw.melts).toBeGreaterThan(0);
    expect(thaw.snow + thaw.melts).toBeCloseTo(5, 9);
});

test("each cause takes its share, from the crops it can hurt", () => {
    const winter = sowing("wheat", 9.2, 1);
    const day = (temperature: number, kind: WeatherKind = "cloudy") => ({ kind, temperature, rain: 0 });
    const at = (now: number, weather = day(10), moisture = 0.6, snow = 0, crop: Crop = "wheat", growth = winter) => dayLosses(crop, growth, now, weather, moisture, snow);
    const none = { dry: 0, wet: 0, frost: 0, storm: 0 };
    expect(at(17)).toEqual(none);
    expect(at(17, day(20), 0.05).dry).toBeGreaterThan(at(17, day(20), 0.25).dry);
    expect(at(17, day(20), 0.25).dry).toBeGreaterThan(0);
    expect(at(17, day(10), 1).wet).toBeGreaterThan(0);
    // Hard frost, but not a light one, nor under snow, nor on what isn't sown in autumn.
    expect(at(12.5, day(-9, "frost")).frost).toBeGreaterThan(0);
    expect(at(12.5, day(-3, "frost"))).toEqual(none);
    expect(at(12.5, day(-9, "frost"), 0.6, 10)).toEqual(none);
    expect(at(2.6, day(-9, "frost"), 0.6, 0, "barley", sowing("barley", 2.5, 1)).frost).toBe(0);
    // A storm flattens what is tall, ripe or not.
    expect(at(12.5, day(5, "storm")).storm).toBe(0);
    expect(at(winter.ripe + 0.1, day(12, "storm")).storm).toBeGreaterThan(0);
    expect(flattens(winter, winter.ripe)).toBe(true);
    // Nothing on what keeps for good, or is being cut.
    expect(exposed(standingRipe("wheat", 5), 7)).toBe(false);
    expect(exposed(winter, 17)).toBe(true);
    expect(exposed({ ...winter, kept: 0.9 }, 17)).toBe(false);
});

test("together the causes never take more than half, and never the crop", () =>
    withWeather((world) => {
        to(world, 2.5);
        const field = square(world);
        plant(world, field.id, "oats", { ...sowing("oats", today(world), 1), spoils: 100 });
        const growth = field.growth!;
        for (let i = 0; i < 2000; i++) addLosses(growth, { dry: 0.05, wet: 0.05, frost: 0.05, storm: 0.05 }, 1);
        expect(weatherLoss(growth)).toBeLessThanOrEqual(MOST_LOST);
        expect(weatherLoss(growth)).toBeGreaterThan(0.95 * MOST_LOST);
        expect(world.resource(Fields).list[0]!.crop).toBe("oats");
        // The next crop starts anew.
        plant(world, field.id, "oats", sowing("oats", today(world), 1));
        expect(weatherLoss(field.growth!)).toBe(0);
    }));

test("over many years a crop on usual soil loses 5 to 15% without water, in a dry year up to about 30%", () => {
    const soil = soilWater({ sand: 42, silt: 35, clay: 23, ph: 6.6, organic: 2.5, moisture: 0.28, drainage: 0.55 });
    const years: { crop: Crop; loss: number; dry: boolean }[] = [];
    for (const [crop, sow] of [["wheat", 8.5], ["rye", 8.5], ["barley", 2.5], ["oats", 2.5], ["maize", 3.5]] as const)
        for (let seed = 1; seed <= 8; seed++)
            for (let year = 1; year <= 5; year++) {
                const growth = sowing(crop, year * 12 + sow, 1);
                let [level, snow] = [0.6, 0];
                for (let step = Math.round((year * 12 + sow) * 120); step / 120 < growth.ripe + 0.4; step++) {
                    const now = step / 120;
                    const weather = dayWeather(seed, Math.floor(step / 4));
                    const lies = lieSnow(snow, weather, 0.25);
                    snow = lies.snow;
                    level = soak(level, soil, weather, Math.max(0, Math.min(1, (now - growth.sown) / (growth.ripe - growth.sown))), lies.melts, 0.25);
                    addLosses(growth, dayLosses(crop, growth, now, weather, level, snow), 0.25);
                }
                years.push({ crop, loss: weatherLoss(growth), dry: yearRain(seed, Math.floor(growth.ripe / 12)) < 1 });
            }
    const mean = (list: { loss: number }[]) => list.reduce((sum, { loss }) => sum + loss, 0) / list.length;
    const usual = years.filter((y) => !y.dry);
    const dry = years.filter((y) => y.dry);
    expect(dry.length).toBeGreaterThan(10);
    expect(mean(usual)).toBeGreaterThan(0.05);
    expect(mean(usual)).toBeLessThan(0.15);
    expect(mean(dry)).toBeGreaterThan(1.2 * mean(usual));
    expect(Math.max(...dry.map((y) => y.loss))).toBeLessThan(0.4);
    expect(Math.max(...years.map((y) => y.loss))).toBeGreaterThan(0.2);
});

test("watering a dry year saves nearly all that dryness takes, and pays for itself on wheat but not on barley in a usual year", () => {
    const soil = soilWater({ sand: 42, silt: 35, clay: 23, ph: 6.6, organic: 2.5, moisture: 0.28, drainage: 0.55 });
    /** What a crop loses to dryness, and passes of a tanker that comes 3 days after it is dry and takes 6 for the field. */
    const grow = (crop: Crop, sow: number, seed: number, year: number, watered: boolean) => {
        const growth = sowing(crop, year * 12 + sow, 1);
        let [level, snow, dry, coming, passes] = [0.6, 0, 0, 0, 0];
        for (let step = Math.round((year * 12 + sow) * 120); step / 120 < growth.ripe; step++) {
            const now = step / 120;
            const weather = dayWeather(seed, Math.floor(step / 4));
            const lies = lieSnow(snow, weather, 0.25);
            snow = lies.snow;
            const { height, ripeness } = lookAt(growth, now);
            level = soak(level, soil, weather, height, lies.melts, 0.25);
            if (coming > 0) {
                coming--;
                level = Math.min(1, level + PASS / soil.holds / 24);
            } else if (watered && level < DRY && ripeness < 0.5) {
                if (++dry > 12) [dry, coming, passes] = [0, 24, passes + 1];
            } else dry = 0;
            addLosses(growth, dayLosses(crop, growth, now, weather, level, snow), 0.25);
        }
        return { lost: growth.weather?.dry ?? 0, all: weatherLoss(growth), passes };
    };
    /** Means over dry or usual years: lost to dryness without and with water, all that is lost without, and euros watering brings and costs for a m². */
    const reckon = (crop: Crop, sow: number, inDry: boolean) => {
        let [n, without, withWater, all, passes] = [0, 0, 0, 0, 0];
        for (let seed = 1; seed <= 12; seed++)
            for (let year = 1; year <= 8; year++) {
                const rain = yearRain(seed, year + (sow > 6 ? 1 : 0));
                if (inDry ? rain >= 1 : rain !== 1) continue;
                const [bare, wet] = [grow(crop, sow, seed, year, false), grow(crop, sow, seed, year, true)];
                n++;
                without += bare.lost;
                withWater += wet.lost;
                all += bare.all;
                passes += wet.passes;
            }
        const { yield: liters, price } = CROP_TYPES[crop];
        return { without: without / n, with: withWater / n, all: all / n, passes: passes / n, brings: ((without - withWater) / n) * 0.8 * liters * (price / 1000), costs: (passes / n) * PASS_RATE * (WATER_PRICE / 1000) };
    };
    const wheat = reckon("wheat", 8.5, true);
    expect(wheat.without).toBeGreaterThan(0.05);
    expect(wheat.with).toBeLessThan(wheat.without / 4);
    expect(wheat.passes).toBeLessThan(3);
    expect(wheat.brings).toBeGreaterThan(1.5 * wheat.costs);
    expect(reckon("wheat", 8.5, false).all).toBeLessThan(0.11);
    const barley = reckon("barley", 2.5, false);
    expect(barley.brings).toBeLessThan(barley.costs);
});

test("weather can be set by hand for some days, or for good, and goes back to the map's own", () =>
    withWeather((world) => {
        const day = 30;
        setWeather(world, "storm", 2);
        expect([0, 1, 2].map((i) => weatherOn(world, day + i).kind)).toEqual(["storm", "storm", spellAt(SEED, day + 2).kind]);
        setWeather(world, "clear");
        expect(weatherOn(world, day + 300).kind).toBe("clear");
        setWeather(world, null);
        expect(weatherNow(world)).toEqual(dayWeather(SEED, day));
        withoutWeather(world);
        expect(weatherNow(world).kind).toBe("clear");
    }));

test("the console sets the weather", () =>
    withWeather(async (world) => {
        registerCommands(world);
        const { lines } = world.resource(Console);
        const run = async (line: string) => {
            await execute(world, line);
            return lines.at(-1)!.text;
        };
        expect(await run("weather rain 3")).toStartWith("Weather: rain");
        expect(world.resource(Weather).forced).toEqual({ kind: "rain", from: 30, days: 3 });
        expect(await run("weather auto")).toEndWith("(the map's own)");
        expect(await run("weather hail")).toStartWith("Weather is clear, cloudy");
        expect(await run("weather rain never")).toStartWith("Give a number of days");
        expect(await run("weather off")).toBe("Weather: off");
        expect(world.resource(Weather).on).toBe(false);
    }));

/** A combine in its lanes, with a job to show for it. */
function harvesting(world: World, field: number): CombineHarvester {
    const combine = machine(world, new CombineHarvester());
    combine.place([0, 0]).drive([{ x: 0, z: 300 }, { x: 5, z: 300 }]);
    world.resource(Harvest).jobs.push({ field, vehicle: combine, header: null, stage: "working", workFrom: 0, workTo: 2, done: false, cleared: false, crop: "wheat", sown: 0 } as never);
    return combine;
}

test("a combine in its lanes stops in the rain and drives on by itself, apart from waiting for its tank", () =>
    withWeather((world) => {
        const combine = harvesting(world, 1);
        const drive = (seconds: number) => {
            for (let t = 0; t < seconds; t += 0.1) {
                mindTheRain(world);
                combine.advance(0.1);
            }
            return combine.position[1];
        };
        setWeather(world, "clear");
        expect(drive(5)).toBeGreaterThan(3);
        setWeather(world, "rain");
        const stopped = drive(10);
        expect(drive(10)).toBe(stopped);
        expect([combine.rainedOff, combine.holding, combine.moving, combine.task]).toEqual([true, false, true, "Harvesting"]);
        // It can be held for its tank as well. When that is over, the rain still holds it.
        combine.holding = true;
        drive(1);
        combine.holding = false;
        expect(drive(5)).toBe(stopped);
        // Its driver may be away with a truck when it dries up, and it waits for them.
        const truck = machine(world, new UtilityTractor());
        setWeather(world, "clear");
        expect(lentDrivers(world)).toBe(0);
        expect(drive(5)).toBe(stopped);
        truck.task = null;
        expect(drive(5)).toBeGreaterThan(stopped);
        expect(combine.rainedOff).toBe(false);
    }));

test("a combine on the road drives on in the rain, and one sent home from the field too", () =>
    withWeather((world) => {
        const combine = harvesting(world, 1);
        const job = world.resource(Harvest).jobs[0]!;
        setWeather(world, "storm");
        job.stage = "out" as never;
        mindTheRain(world);
        expect(combine.rainedOff).toBe(false);
        job.stage = "working";
        mindTheRain(world);
        expect(combine.rainedOff).toBe(true);
        combine.drive([{ x: 50, z: 0 }]);
        expect(combine.rainedOff).toBe(false);
    }));

test("no harvest starts while it is wet, and the reason is said after what there is to buy", () =>
    withWeather((world) => {
        const field = square(world);
        plant(world, field.id, "wheat", standingRipe("wheat", today(world)));
        setWeather(world, "rain");
        expect(tooWetToCut(world)).toBe(true);
        expect(wetProblem(world)).toBe("Too wet to harvest: it is raining");
        expect(harvestProblem(world, field.id)).not.toContain("Too wet");
        const combine = machine(world, new CombineHarvester());
        combine.task = null;
        if (combine.detachable) machine(world, new GrainHeader()).task = null;
        expect(harvestProblem(world, field.id)).toBe("Too wet to harvest: it is raining");
        harvesting(world, field.id);
        expect(HarvestWork.helpProblem(world, field.id)).toBe("Too wet to harvest: it is raining");
        expect(HarvestWork.spare(world)).toBeFalsy();
        world.resource(Harvest).jobs.length = 0;
        setWeather(world, "snow");
        expect(harvestProblem(world, field.id)).toBe("Too wet to harvest: it is snowing");
        setWeather(world, "frost");
        expect(tooWetToCut(world)).toBe(false);
        expect(harvestProblem(world, field.id) ?? "").not.toContain("Too wet");
    }));

test("the report is right for three days, and honest about the chances after that", () => {
    const said = new Map<number, { wet: number; all: number }>();
    for (let seed = 0; seed < 40; seed++)
        for (let day = 400; day < 760; day += 3)
            for (let ahead = DAYS_SURE + 1; ahead <= DAYS_TOLD; ahead++) {
                const wet = isWet(dayWeather(seed, day).kind);
                const chance = rainChance(seed, day, ahead, wet);
                const tens = Math.min(4, Math.floor(chance * 5));
                const bin = said.get(tens) ?? { wet: 0, all: 0 };
                said.set(tens, { wet: bin.wet + (wet ? 1 : 0), all: bin.all + 1 });
            }
    // Of the days said to have about so much of a chance, about that many are wet.
    for (const [tens, { wet, all }] of said) {
        expect(all).toBeGreaterThan(300);
        expect(wet / all).toBeGreaterThan(tens / 5 - 0.08);
        expect(wet / all).toBeLessThan((tens + 1) / 5 + 0.08);
    }
    return withWeather((world) => {
        const told = forecast(world);
        expect(told).toHaveLength(DAYS_TOLD + 1);
        for (const { day, sure, kind, rain, temperature, ahead } of told) {
            expect(sure).toBe(ahead <= DAYS_SURE);
            if (sure) expect({ kind, rain, temperature }).toEqual(weatherOn(world, day));
        }
        expect(told.some((d) => !d.sure && d.chance > 0 && d.chance < 1)).toBe(true);
        expect(outlook(world, 36)).toEqual(outlook(world, 36));
        expect([dayText(30), dayText(59), dayText(60)]).toEqual(["1 February", "30 February", "1 March"]);
    });
});

test("the report warns of what the days ahead mean for the fields", () =>
    withWeather((world) => {
        to(world, 7.2);
        const field = square(world);
        plant(world, field.id, "wheat", { ...sowing("wheat", today(world) - 11, 1), ripe: today(world) - 0.1, spoils: 100 });
        setWeather(world, "clear", 2);
        world.resource(Weather).forced = { kind: "clear", from: 0, days: 1000 };
        expect(warnings(world).join()).not.toContain("ripe");
        setWeather(world, "rain");
        expect(warnings(world)[0]).toContain("Wet until");
        expect(warnings(world)[0]).toContain("1 field is ripe");
        setWeather(world, "storm");
        expect(warnings(world).join()).toContain("Storm today: it can flatten the tall crop on 1 field");
        to(world, 12.5);
        plant(world, field.id, "wheat", sowing("wheat", 9.2, 1));
        setWeather(world, "frost");
        expect(warnings(world)).toEqual(["Hard frost today: 1 field of winter crops without snow to shield it", ...(needsWater(world, field) ? [expect.any(String)] : [])]);
        world.resource(Weather).snow = 10;
        expect(warnings(world).join()).not.toContain("frost");
        to(world, 17);
        setWeather(world, "clear");
        weatherStep(world);
        pass(world, 0.8, 5);
        expect(warnings(world).join()).toMatch(/Dry until \d+ \w+ at least: 1 field needs water\. Buy a water tanker in the shop, or build a sprinkler/);
    }));

test("snow that falls whitens the ground, on top of the time of year, but not behind the main menu", () =>
    withWeather((world) => {
        to(world, 10.5);
        expect(seasonShown(world).snow).toBe(0);
        world.resource(Weather).snow = 3;
        expect(seasonShown(world).snow).toBeCloseTo(0.5, 6);
        world.resource(Scenery).month = 5.3;
        expect(seasonShown(world).snow).toBe(0);
        world.resource(Scenery).month = null;
        to(world, 12.5);
        expect(seasonShown(world).snow).toBe(1);
    }));

test("looks ease into each other, and a clear day looks as it did before there was weather", () => {
    const half = blend(WEATHER_LOOKS.clear, WEATHER_LOOKS.rain, 0.5);
    expect(half.sun).toBeCloseTo(0.65, 6);
    expect(half.zenith[0]).toBeCloseTo((137 + 122) / 2, 6);
    expect(blend(WEATHER_LOOKS.clear, WEATHER_LOOKS.storm, 1)).toEqual(WEATHER_LOOKS.storm);
    expect(WEATHER_LOOKS.clear).toMatchObject({ clouds: 0.25, thick: 0.4, haze: 0.35, sun: 1, sky: 1, rain: 0, snow: 0 });
});

test("the look follows the weather with the game's time, and stands still with it", () =>
    withWeather((world) => {
        const frame = (delta: number) => {
            const clock = world.resource(Clock);
            Object.assign(clock, { delta, elapsed: clock.elapsed + delta, running: delta > 0 });
            WeatherLookPlugin.systems![0]!.update!(world);
            return world.resource(WeatherLook).now!.rain;
        };
        setWeather(world, "clear");
        expect(frame(1)).toBe(0);
        setWeather(world, "rain");
        expect(frame(0)).toBe(0);
        const some = frame(1);
        expect(some).toBeGreaterThan(0);
        expect(frame(0)).toBe(some);
        expect(frame(1)).toBeGreaterThan(some);
        expect(frame(100)).toBe(WEATHER_LOOKS.rain.rain);
    }));

test("rain is one mesh of streaks, and its shader compiles to WGSL", () => {
    const { vertices, indices, own } = streakMesh(50);
    expect([vertices.length, indices.length, own.length]).toEqual([1600, 300, 200]);
    expect(Math.max(...indices)).toBe(199);
    for (let i = 0; i < 200; i++) expect(Math.max(...vertices.subarray(i * 8, i * 8 + 3).map(Math.abs))).toBeLessThanOrEqual(0.5);
    const { vertex, fragment } = FallMaterial as unknown as Record<"vertex" | "fragment", never>;
    expect(tgpu.resolve([vertex])).toContain("fn vertex");
    expect(tgpu.resolve([fragment])).toContain("fn fragment");
});

test("rain is heard for as long as it falls, and not while the game stands still", async () => {
    const app = await createApp({ defaults: false, plugins: [AudioPlugin] });
    try {
        const { world } = app;
        connect(world, inProcess(world));
        const volumes = () => [...world.query([Sound])].map((sound) => world.storage(Sound).volume.get(sound));
        const frame = (delta: number, rain: number) => {
            Object.assign(world.resource(Clock), { delta, running: delta > 0 });
            world.resource(WeatherLook).now = { ...WEATHER_LOOKS.rain, rain };
            updateRain(world);
            return volumes();
        };
        world.resource(RainSound).clip = registerClip(world, new Float32Array(8));
        expect(frame(1, 0.6)).toEqual([]);
        world.resource(Weather).on = true;
        expect(frame(1, 0)).toEqual([]);
        const [soft] = frame(1, 0.3);
        expect(frame(1, 1)).toHaveLength(1);
        expect(volumes()[0]!).toBeGreaterThan(soft!);
        expect(frame(0, 1)).toEqual([]);
        expect(frame(1, 1)).toHaveLength(1);
        expect(frame(1, 0)).toEqual([]);
        expect(rainVolume(1, 400)).toBeLessThan(rainVolume(1, 50));
        expect(world.resource(RtsCamera).shownDistance).toBeGreaterThan(0);
    } finally {
        app.dispose();
    }
    const noise = rainNoise(8000);
    const loudest = noise.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
    expect(loudest).toBeGreaterThan(0.2);
    expect(loudest).toBeLessThanOrEqual(1);
});

test("without the plugin there is no weather: nothing is wet, and nothing is lost", async () => {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const field: Field = square(world);
        weatherStep(world);
        expect([tooWetToCut(world), moistureOf(world, field), needsWater(world, field), wetProblem(world)]).toEqual([false, null, false, null]);
    } finally {
        app.dispose();
    }
});
