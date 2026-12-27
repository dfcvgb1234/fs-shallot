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
    expect(await texts(page, ".build-tab")).toEqual([]);
    expect(await text(page, ".construction .plan-row")).toBe("Vehicle barn × 2 months left");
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
