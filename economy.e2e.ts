import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";
import { buyLand, click, clickSpots, open, SPOTS, texts, until } from "./tests/browser-helpers";

// The clock, the plan and what is under construction, in the browser. What planning does is checked in
// tests/economy.node.ts.
test.use(pipelineWarnings);

const text = async (page: Page, selector: string) => (await texts(page, selector))[0] ?? "";

test("the plan opens, prices what is drawn, is confirmed, and gets built as time goes by", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".top-bar");
    const { press } = await open(page, frames);
    /** Run frames until the elements say this: a slow adapter takes several to get to a key or click. */
    const shows = (selector: string, expected: string[]) => until(frames, () => texts(page, selector)).toEqual(expected);
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    expect(await text(page, ".top-money")).toBe("€500,000");
    const left = 500_000 - (await buyLand(page, frames));
    const euros = (amount: number) => `€${amount.toLocaleString("en")}`;
    await shows(".top-money", [euros(left)]);
    expect(await text(page, ".top-date")).toContain("February, year 1 · Winter");
    expect(await texts(page, ".build-tab")).toEqual([]);
    expect(await texts(page, ".plan-panel")).toEqual([]);
    await press("Space");
    await shows(".speed.active", ["❚❚"]);
    // A speed's key sets time going again.
    for (const [key, speed] of [["2", "3×"], ["3", "10×"], ["4", "30×"], ["1", "1×"]] as const) {
        await press(key);
        await shows(".speed.active", [speed]);
    }
    await press("Space");
    await shows(".speed.active", ["❚❚"]);

    // The first tool taken up opens the plan.
    await press("b");
    await until(frames, () => text(page, ".build-hint")).toContain("€40,000, 2 months");
    expect(await page.evaluate(() => document.querySelector<HTMLButtonElement>(".plan-confirm")!.disabled)).toBe(true);
    await clickSpots(page, frames, SPOTS, async () => (await texts(page, ".plan-row")).length > 0);
    await shows(".plan-row", ["Vehicle barn €40,000 × 2 months"]);
    expect(await text(page, ".plan-total")).toBe("€40,000");
    expect(await text(page, ".plan-rest")).toBe(euros(left - 40_000));
    expect(await text(page, ".top-money")).toBe(euros(left));
    await shot("plan");

    // Closed, the plan is kept; undone, it is empty.
    await press("l");
    await shows(".plan-panel", []);
    await press("l");
    await until(frames, () => texts(page, ".plan-row")).toHaveLength(1);

    await click(page, ".plan-confirm", "Confirm");
    await shows(".top-money", [euros(left - 40_000)]);
    await shows(".build-tab", []);
    await shows(".construction .plan-row", ["Vehicle barn × 2 months left"]);
    const date = await text(page, ".top-date");
    await click(page, ".speed", "30×");
    await until(frames, () => text(page, ".top-date")).not.toBe(date);
    await until(frames, () => page.evaluate(() => document.querySelector<HTMLElement>(".progress span")!.style.width)).not.toBe("0%");
    await shot("construction");

    // Stopping it takes two presses, and pays back what isn't done.
    await press("Space");
    await shows(".speed.active", ["❚❚"]);
    await page.evaluate(() => {
        const cancel = document.querySelector<HTMLElement>(".construction .plan-remove")!;
        cancel.click();
        cancel.click();
    });
    await shows(".construction", []);
    const money = Number((await text(page, ".top-money")).replace(/\D/g, ""));
    expect(money).toBeGreaterThan(left - 20_000);
    expect(money).toBeLessThan(left);

    // With no workers there is one driver.
    await click(page, ".machines-toggle", "Machines");
    await shows(".worker-line", ["You Free"]);
    expect((await text(page, ".workers-title")).toLowerCase()).toBe("drivers · 1 of 1 free");
});

test("time that goes slower than its button says shows how fast it really goes", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 2);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".top-bar");
    await open(page, frames);
    expect(await texts(page, ".real-speed")).toEqual([]);
    // Frames of more than the 0.1 seconds that one may stand for, as on a computer that can't keep up.
    const slowly = async () => {
        await page.waitForTimeout(250);
        await frames.run();
    };
    await click(page, ".speed", "30×");
    await expect.poll(async () => { await slowly(); return (await texts(page, ".real-speed"))[0] ?? ""; }, { timeout: TIMEOUT.browser, intervals: [0] }).toMatch(/^Running at ([1-9]|[12]\d)×$/);
    expect(await texts(page, ".speed.active")).toEqual(["30×"]);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/real-speed.png` });
    await click(page, ".speed", "1×");
    await until(frames, () => texts(page, ".real-speed")).toEqual([]);
});

test("land is bought on a loan, the bank keeps the books, and money below zero shows in red", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".top-bar");
    await open(page, frames);
    const shows = (selector: string, expected: string[]) => until(frames, () => texts(page, selector)).toEqual(expected);
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    // Land on a loan: four ways to pay, and how often. The money stays, and the bank has it on its books.
    await until(frames, () => texts(page, ".land-panel")).toHaveLength(1);
    await clickSpots(page, frames, SPOTS, async () => (await texts(page, ".plot-card .buy-on-loan")).length > 0);
    await click(page, ".plot-card .buy-on-loan", "Buy with a loan");
    await until(frames, () => texts(page, ".take-loan")).toHaveLength(4);
    expect((await texts(page, ".loan-years")).map((years) => years.split(" at ")[0])).toEqual(["5 years", "10 years", "15 years", "20 years"]);
    expect(await text(page, ".loan-offer")).toContain("Installments 60");
    await click(page, ".loan-every", "Yearly");
    await until(frames, () => text(page, ".loan-offer")).toContain("Installments 5");
    await click(page, ".loan-every", "Quarterly");
    await until(frames, () => text(page, ".loan-offer")).toContain("Installments 20");
    await shot("loan");
    await click(page, ".take-loan", "Take this loan");
    await shows(".loan-window", []);
    await until(frames, () => texts(page, ".land-list .field-row")).toHaveLength(1);
    expect(await text(page, ".top-money")).toBe("€500,000");
    await click(page, ".plot-card button", "×");
    await click(page, ".bank-toggle", "Bank");
    await until(frames, () => texts(page, ".loan-row")).toHaveLength(1);
    expect(await text(page, ".loan-row")).toMatch(/plot \d+ On time €[\d,]+ €[\d,]+ a quarter at/i);

    await shot("bank");
    // Paid off, the land is worth a credit line.
    await click(page, ".pay-off", "Pay off");
    await until(frames, () => texts(page, ".loan-row")).toEqual([]);
    expect(await text(page, ".top-money")).not.toBe("€500,000");

    // Seed, or anything else, may take the money below zero, which shows in red.
    const color = () => page.evaluate(() => getComputedStyle(document.querySelector(".top-money")!).color);
    const ink = await color();
    await page.keyboard.press("Backquote");
    await page.locator(".console-input").fill("money -99999999");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Backquote");
    await shows(".top-money", ["€0"]);
    expect(await color()).toBe(ink);
    await click(page, ".land-toggle", "Land");
    await click(page, ".land-list .field-row", "Plot");
    await click(page, ".take-sample", "Sample the soil");
    await until(frames, () => text(page, ".top-money")).toMatch(/^−€/);
    expect(await color()).not.toBe(ink);
    await click(page, ".plot-card button", "×");
    await shot("below-zero");
});
