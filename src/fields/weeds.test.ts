import { expect, test } from "bun:test";
import { type Growth, sowing, standingRipe } from "./crop-types";
import { weedCover, WEED_LOSS, weedLoss, weedPressure } from "./weeds";

/** Barley sown in the middle of March, ripe in July, and wheat sown in September, ripe in August. */
const barley = (weeds: number, sprayed: number | null = null): Growth => ({ ...sowing("barley", 2.5, 1, weeds), sprayed });
const wheat = (weeds: number, sprayed: number | null = null): Growth => ({ ...sowing("wheat", 8.5, 1, weeds), sprayed });
const bare = { soil: "worked", workedBy: null, previous: null, bareSince: 6 } as const;

test("weeds come up with the crop, and take more the longer they stand", () => {
    const crop = barley(1);
    expect(crop.ripe).toBe(6);
    const months = [2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5];
    const [cover, loss] = [months.map((m) => weedCover(crop, m)), months.map((m) => weedLoss(crop, m))];
    expect([cover[0], loss[0]]).toEqual([0, 0]);
    for (let i = 1; i < months.length; i++) {
        expect(cover[i]!).toBeGreaterThanOrEqual(cover[i - 1]!);
        expect(loss[i]!).toBeGreaterThanOrEqual(loss[i - 1]!);
    }
    expect(cover.at(-1)).toBe(1);
    expect(loss.at(-1)).toBeCloseTo(WEED_LOSS, 9);
    // Most of the loss is still to come when the crop is half grown.
    expect(weedLoss(crop, 4.3)).toBeLessThan(WEED_LOSS * 0.35);
});

test("in what is sown in autumn they wait for spring", () => {
    const crop = wheat(1);
    expect(crop.ripe).toBe(19);
    expect(weedCover(crop, 13.9)).toBe(0);
    expect(weedCover(crop, 15.5)).toBeGreaterThan(0.3);
});

test("sprayed ones wither within days and stay away, and the sooner the less is lost", () => {
    const [early, late] = [barley(1, 3.2), barley(1, 4.8)];
    expect(weedCover(late, 4.8)).toBeGreaterThan(0.9);
    expect(weedCover(late, 4.85)).toBeLessThan(weedCover(late, 4.8));
    for (const at of [5, 5.5, 7]) expect(weedCover(late, at)).toBe(0);
    expect(weedLoss(early, 6)).toBeLessThan(weedLoss(late, 6) / 4);
    expect(weedLoss(late, 6)).toBe(weedLoss(late, 4.8));
    expect(weedLoss(late, 6)).toBeLessThan(WEED_LOSS / 2);
});

test("a crop that stands ripe from the start has none unless some are put there", () => {
    expect([weedCover(standingRipe("wheat", 5), 5), weedLoss(standingRipe("wheat", 5), 9)]).toEqual([0, 0]);
    expect(weedCover({ ...standingRipe("wheat", 5), weeds: 0.6 }, 5)).toBeCloseTo(0.6, 9);
});

test("a plough buries most of them, a seedbed some more, and the same crop again brings more", () => {
    const pressure = (field: Partial<Parameters<typeof weedPressure>[0]>) => weedPressure({ ...bare, ...field }, "wheat", 8.5);
    const [none, disc, cultivator, plough] = [null, "disc-harrow", "cultivator", "plough"].map((workedBy) => pressure({ workedBy } as object));
    expect(none!).toBeGreaterThan(disc!);
    expect(disc!).toBeGreaterThan(cultivator!);
    expect(cultivator!).toBeGreaterThan(plough!);
    expect(pressure({ workedBy: "plough", soil: "fine" })).toBeLessThan(plough!);
    expect(pressure({ workedBy: "plough", previous: "wheat" })).toBeGreaterThan(plough!);
    expect(pressure({ workedBy: "plough", previous: "barley" })).toBe(plough!);
    expect(pressure({ previous: "wheat" })).toBeLessThanOrEqual(1);
});
