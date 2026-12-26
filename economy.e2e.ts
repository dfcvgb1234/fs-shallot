import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";
import { click, clickSpots, open, texts } from "./tests/browser-helpers";

// The clock, the plan and what is under construction, in the browser. What planning does is checked in
// tests/economy.node.ts.
test.use(pipelineWarnings);

const text = async (page: Page, selector: string) => (await texts(page, selector))[0] ?? "";

test("the plan opens, prices what is drawn, is confirmed, and gets built as time goes by", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 1440, height: 810 });
    const frames = await holdFrames(page, ".top-bar");
    const { press } = await open(page, frames);
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    expect(await text(page, ".top-money")).toBe("€400,000");
    expect(await text(page, ".top-date")).toContain("March, year 1");
    expect(await texts(page, ".build-tab")).toEqual([]);
    expect(await texts(page, ".plan-panel")).toEqual([]);
    await press("Space");
    expect(await texts(page, ".speed.active")).toEqual(["❚❚"]);

    // The first tool taken up opens the plan.
    await press("b");
    expect(await text(page, ".build-hint")).toContain("€40,000, 3 months");
    expect(await page.evaluate(() => document.querySelector<HTMLButtonElement>(".plan-confirm")!.disabled)).toBe(true);
    await clickSpots(page, frames, [[620, 400], [560, 330], [700, 330], [620, 300], [520, 440], [760, 440]], async () => (await texts(page, ".plan-row")).length > 0);
    expect(await text(page, ".plan-row")).toBe("Vehicle barn €40,000 × 3 months");
    expect(await text(page, ".plan-total")).toBe("€40,000");
    expect(await text(page, ".plan-rest")).toBe("€360,000");
    expect(await text(page, ".top-money")).toBe("€400,000");
    await shot("plan");

    // Closed, the plan is kept; undone, it is empty.
    await press("l");
    expect(await texts(page, ".plan-panel")).toEqual([]);
    await press("l");
    expect(await texts(page, ".plan-row")).toHaveLength(1);

    await click(page, ".plan-confirm", "Confirm");
    await frames.run();
    await frames.run();
    expect(await text(page, ".top-money")).toBe("€360,000");
    expect(await texts(page, ".build-tab")).toEqual([]);
    expect(await text(page, ".construction .plan-row")).toBe("Vehicle barn × 3 months left");
    const date = await text(page, ".top-date");
    await click(page, ".speed", "10×");
    await expect.poll(async () => { await frames.run(); return text(page, ".top-date"); }, { timeout: TIMEOUT.browser }).not.toBe(date);
    await expect.poll(async () => { await frames.run(); return page.evaluate(() => document.querySelector<HTMLElement>(".progress span")!.style.width); }, { timeout: TIMEOUT.browser }).not.toBe("0%");
    await shot("construction");

    // Stopping it takes two presses, and pays back what isn't done.
    await press("Space");
    await click(page, ".construction .plan-remove", "×");
    await frames.run();
    await frames.run();
    expect(await text(page, ".construction .plan-remove")).toBe("Sure?");
    await click(page, ".construction .plan-remove", "Sure?");
    await frames.run();
    await frames.run();
    expect(await texts(page, ".construction")).toEqual([]);
    const money = Number((await text(page, ".top-money")).replace(/\D/g, ""));
    expect(money).toBeGreaterThan(380_000);
    expect(money).toBeLessThan(400_000);
});
