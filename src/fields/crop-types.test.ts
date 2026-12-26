import { expect, test } from "bun:test";
import { nextMonth } from "../economy/clock";
import { seasonAt, seasonName } from "../seasons";
import { suitability } from "../terrain/soil";
import { CROP_TYPES, type Crop, CROPS, lookAt, shareLeft, soilYield, sowable, sowing, SPOIL_MONTHS, stageText } from "./crop-types";

const [APRIL, SEPTEMBER] = [3, 8];

test("a crop is sown in its own months, every year", () => {
    const inMonth = (month: number) => CROPS.filter((crop) => sowable(crop, month + 0.5));
    for (const year of [0, 12, 36]) {
        expect(inMonth(year + 2)).toEqual(["barley", "oats"]);
        expect(inMonth(year + 3)).toEqual(["barley", "oats", "maize"]);
        expect(inMonth(year + 9)).toEqual(["wheat", "rye"]);
        for (const month of [0, 1, 5, 6, 7, 10, 11]) expect(inMonth(year + month)).toEqual([]);
    }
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
    for (const crop of CROPS) {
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
