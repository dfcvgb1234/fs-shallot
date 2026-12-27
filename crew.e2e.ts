import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, clickSpots, open, texts, until } from "./tests/browser-helpers";

// Sending a second combine to a field from its card, in the browser. How they share it is checked in
// tests/crew.node.ts.
test.use(pipelineWarnings);

test("the field's card sends another combine to help, and says why when none can", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 5);
    await page.setViewportSize({ width: 960, height: 600 });
    const frames = await holdFrames(page, ".build-bar");
    const { press } = await open(page, frames, "/?sandbox");

    await press("b");
    await until(frames, () => texts(page, ".build-tool.active")).toEqual(["Vehicle barn B"]);
    await clickSpots(page, frames, [[700, 300], [660, 240], [700, 200], [640, 340], [700, 380]], async () => (await texts(page, ".build-tool.active")).length === 0);
    await press("v");
    await until(frames, () => texts(page, ".shop-item")).not.toEqual([]);
    await click(page, ".shop-item", "Combine harvester");
    for (let bought = 0; bought < 2; bought++) {
        await until(frames, () => texts(page, ".shop-problem")).toEqual([]);
        await click(page, ".shop-buy", "Get it");
        await frames.run();
    }
    await press("v");
    await until(frames, () => texts(page, ".shop-window")).toEqual([]);

    await press("f");
    for (const [x, y] of [[380, 160], [560, 160], [560, 300], [380, 300]] as const) {
        await page.mouse.move(x, y);
        await frames.run();
        await page.mouse.down();
        await frames.run();
        await page.mouse.up();
        await frames.run();
    }
    await press("Enter");
    // Without a drill the sandbox has the crop stand there at once.
    await until(frames, () => texts(page, ".sow")).toHaveLength(1);
    await click(page, ".sow", "Sow");
    await until(frames, () => texts(page, ".button.harvest")).toEqual(["Harvest with combine"]);
    expect(await texts(page, ".send-help")).toEqual([]);
    await click(page, ".button.harvest", "Harvest");
    await until(frames, () => texts(page, ".send-help")).toEqual(["Send another combine"]);
    await until(frames, () => page.locator(".send-help").isEnabled()).toBe(true);
    await click(page, ".send-help", "Send");
    await until(frames, async () => (await texts(page, ".harvest-status"))[0]).toMatch(/^2 combines · /);
    await until(frames, () => page.locator(".send-help").isDisabled()).toBe(true);
    await until(frames, () => texts(page, ".field-hint")).toContain("All combines are busy.");
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/crew-card.png` });
});
