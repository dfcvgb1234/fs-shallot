import { expect, test } from "bun:test";
import { nextMonth } from "../economy/clock";
import { seasonAt, seasonName } from "../seasons";
import { suitability } from "../terrain/soil";
import { CROP_TYPES, cropMonths, type Crop, CROPS, dormant, GRAINS, lookAt, nextCut, regrown, seasonEnd, shareLeft, soilYield, sowable, sowing, SPOIL_MONTHS, stageText, standingRipe } from "./crop-types";

const [APRIL, SEPTEMBER] = [3, 8];

test("a crop is sown in its own months, every year", () => {
    const inMonth = (month: number) => CROPS.filter((crop) => sowable(crop, month + 0.5));
    for (const year of [0, 12, 36]) {
        expect(inMonth(year + 2)).toEqual(["barley", "oats", "grass"]);
        expect(inMonth(year + 3)).toEqual(["barley", "oats", "maize", "grass"]);
        expect(inMonth(year + 7)).toEqual(["grass"]);
        expect(inMonth(year + 8)).toEqual(["wheat", "rye", "grass"]);
        expect(inMonth(year + 9)).toEqual(["wheat", "rye"]);
        for (const month of [0, 1, 5, 6, 10, 11]) expect(inMonth(year + month)).toEqual([]);
    }
    expect(cropMonths("barley")).toBe("Sow Mar–Apr · harvest Jul–Aug");
    expect(cropMonths("grass")).toBe("Sow Mar–Apr or Aug–Sep · cut May–Sep");
    expect(sowable("barley", 4)).toBe(false);
    expect(sowable("barley", 3.999)).toBe(true);
});

test("what is sown is ripe at its next harvest, across the turn of the year for winter crops", () => {
    expect(nextMonth(8.5, 6)).toBe(18);
    expect(nextMonth(6, 6)).toBe(6);
    expect(sowing("barley", APRIL + 0.9, 1)).toMatchObject({ ripe: 6, spoils: 8 });
    expect(sowing("maize", APRIL, 1)).toMatchObject({ ripe: 9, spoils: 11 });
    expect(sowing("wheat", SEPTEMBER, 1)).toMatchObject({ ripe: 12 + 7, spoils: 12 + 9 });
    expect(sowing("rye", 12 + SEPTEMBER + 1.9, 1)).toMatchObject({ ripe: 24 + 6 });
});

test("crops grow and ripen smoothly, and winter crops wait for spring", () => {
    for (const crop of GRAINS) {
        const growth = sowing(crop, CROP_TYPES[crop].sow[0] + 0.5, 1);
        let last = { height: 0, ripeness: 0, spoiled: 0 };
        for (let now = growth.sown; now <= growth.spoils + SPOIL_MONTHS; now += 0.02) {
            const look = lookAt(growth, now);
            for (const key of ["height", "ripeness", "spoiled"] as const) {
                expect(look[key]).toBeGreaterThanOrEqual(last[key] - 1e-9);
                expect(look[key] - last[key]).toBeLessThan(0.05);
            }
            last = look;
        }
        expect(last.height).toBe(1);
        expect(last.ripeness).toBe(1);
        expect(stageText(growth, growth.sown)).toBe("Sown");
        expect(stageText(growth, growth.ripe - 0.4)).toBe("Ripening");
        expect(stageText(growth, growth.ripe)).toBe("Ripe");
    }
    const wheat = sowing("wheat", SEPTEMBER, 1);
    expect(lookAt(wheat, 12).height).toBeCloseTo(lookAt(wheat, 14).height, 5);
    expect(lookAt(wheat, 13).height).toBeGreaterThan(0.05);
    expect(lookAt(wheat, 13).height).toBeLessThan(0.2);
});

test("after its harvest months a crop is lost bit by bit, unless the harvest has begun", () => {
    const growth = sowing("barley", APRIL, 1);
    expect(shareLeft(growth, 7.99)).toBe(1);
    expect(shareLeft(growth, 9)).toBeCloseTo(0.5, 6);
    expect(shareLeft(growth, 10)).toBe(0);
    expect(stageText(growth, 8.5)).toBe("Overripe");
    growth.kept = shareLeft(growth, 9);
    expect(shareLeft(growth, 12)).toBeCloseTo(0.5, 6);
});

test("grass is ready up to three times a year, and not in winter", () => {
    let growth = sowing("grass", 7.5, 0.4);
    // Sown in late summer it takes root, and is first cut the year after.
    expect(growth.ripe).toBeCloseTo(12 + 4.2, 6);
    expect(growth.sward!.until).toBe(12 + 9);
    const cuts: number[] = [];
    for (let i = 0; i < 6; i++) {
        cuts.push(growth.ripe);
        growth = regrown(growth, growth.ripe);
    }
    expect(cuts).toEqual([16.2, 17.8, 19.4, 28.2, 29.8, 31.4].map((at) => expect.closeTo(at, 6)));
    // Sown in spring there is time for two in the first year.
    const spring = sowing("grass", 2.5, 0.4);
    expect([spring.ripe, nextCut(spring.ripe)]).toEqual([4.9, 6.5].map((at) => expect.closeTo(at, 6)));
    expect([dormant(spring, 6), dormant(spring, 11), dormant(spring, 13), dormant(spring, 15)]).toEqual([false, true, true, false]);
    expect([seasonEnd(4.2), seasonEnd(9), seasonEnd(16)]).toEqual([9, 9, 21]);
});

test("a cut gives what has grown since the last one, and old grass poorer hay, but never none", () => {
    const growth = regrown(standingRipe("grass", 4), 4);
    const share = (now: number) => shareLeft(growth, now);
    expect(share(growth.ripe)).toBeCloseTo(0.8, 6);
    expect(share(growth.ripe + 0.2)).toBeGreaterThan(share(growth.ripe));
    expect(share(6.5)).toBe(1);
    expect(share(8)).toBeLessThan(1);
    expect(share(30)).toBeCloseTo(0.75, 6);
    expect([stageText(growth, 4.5), stageText(growth, 6), stageText(growth, 7.5)]).toEqual(["Growing", "Ready to cut", "Old, cut it soon"]);
    // What is being cut keeps what it had.
    growth.kept = 0.9;
    expect(share(30)).toBe(0.9);
    // Grass that was set ready is so whatever the season.
    expect(shareLeft(standingRipe("grass", 0), 40)).toBe(1);
});

test("a cut starts the grass anew: half of the weeds are gone, and what the weather did is over", () => {
    const old = { ...sowing("grass", 3, 0.4, 0.6), kept: 0.9, sprayed: 4, weather: { drought: 0.1 } as never };
    expect(regrown(old, 6)).toMatchObject({ sown: 3, kept: null, weeds: 0.3, sprayed: 4, weather: undefined, yield: 0.4, sward: { since: 6, until: old.sward!.until } });
});

test("grass grows smoothly toward a cut, is short after it and over winter, and never turns golden", () => {
    let growth = sowing("grass", 3, 0.4);
    let last = 0;
    for (let now = 3; now < 30; now += 0.02) {
        if (Math.abs(now - 7) < 0.01) {
            expect(last).toBeGreaterThan(0.9);
            growth = regrown(growth, now);
            last = lookAt(growth, now).height;
            expect(last).toBeLessThan(0.2);
        }
        const look = lookAt(growth, now);
        expect([look.ripeness, look.spoiled]).toEqual([0, 0]);
        expect(Math.abs(look.height - last)).toBeLessThan(0.05);
        last = look.height;
    }
    expect(lookAt(growth, 13.5).height).toBeCloseTo(0.15, 2);
    expect(lookAt(growth, 17).height).toBeGreaterThan(0.9);
    expect([stageText(growth, 14), stageText(sowing("grass", 3, 1), 3), stageText(sowing("grass", 3, 1), 3.7)]).toEqual(["Old, cut it soon", "Sown", "Sprouting"]);
});

test("the soil decides which crop does well, and how much it gives", () => {
    const loam = { sand: 40, silt: 38, clay: 22, ph: 6.8, organic: 3, moisture: 0.5, drainage: 0.6 };
    const best = (soil: typeof loam) => {
        const fit = Object.fromEntries(suitability(soil, 1).map((s) => [s.name, s.suitability]));
        return CROPS.reduce((a, b) => (fit[CROP_TYPES[b].soil]! > fit[CROP_TYPES[a].soil]! ? b : a));
    };
    expect(best({ ...loam, sand: 78, silt: 15, clay: 7, ph: 5.8, moisture: 0.25, drainage: 0.9 })).toBe<Crop>("rye");
    expect(best({ ...loam, ph: 5.3, moisture: 0.75, drainage: 0.25 })).toBe<Crop>("oats");
    expect(suitability(loam, 1).find((s) => s.name === "Wheat")!.suitability).toBe(1);

    expect(soilYield(1, 80)).toBe(1);
    expect(soilYield(0, 80)).toBeCloseTo(0.4, 6);
    expect(soilYield(1, 0)).toBeCloseTo(0.4, 6);
    expect(soilYield(0.5, 60)).toBeLessThan(soilYield(0.9, 60));
});

test("the seasons run smoothly round the year, with snow in winter only", () => {
    let last = seasonAt(-0.01);
    for (let now = 0; now < 24; now += 0.01) {
        const season = seasonAt(now);
        for (const key of Object.keys(season) as (keyof typeof season)[]) {
            expect(season[key]).toBeGreaterThanOrEqual(0);
            expect(season[key]).toBeLessThanOrEqual(1);
            expect(Math.abs(season[key] - last[key])).toBeLessThan(0.04);
        }
        last = season;
    }
    for (const now of [0.5, 1.5, 12.5]) expect(seasonAt(now).snow).toBe(1);
    for (let now = 3; now < 11; now += 0.25) expect(seasonAt(now).snow).toBe(0);
    expect(seasonAt(9.9).autumn).toBe(1);
    expect(seasonAt(4.6).fresh).toBe(1);
    expect([1, 2, 5, 8, 11].map(seasonName)).toEqual(["Winter", "Spring", "Summer", "Autumn", "Winter"]);
});
