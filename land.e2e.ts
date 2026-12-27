import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, clickSpots, open, SPOTS, texts, until } from "./tests/browser-helpers";

// Buying land in the browser. What owning it allows is checked in src/countryside/land.test.ts.
test.use(pipelineWarnings);

test("a new farm is asked to buy land first, and can build on it once it has", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 960, height: 600 });
    const frames = await holdFrames(page, ".dock");
    // On other land than what lay behind the main menu: what came with that is gone.
    const { press } = await open(page, frames, "/", "00000abc");
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    await until(frames, () => texts(page, ".land-hint")).toHaveLength(1);
    expect((await texts(page, ".land-hint"))[0]).toContain("You own no land yet");
    expect(await texts(page, ".land-list .field-row")).toEqual([]);
    await shot("land");

    // Nothing can be built yet.
    await press("b");
    const pointed = async () => {
        await page.mouse.move(480, 260);
        await frames.run();
        return (await texts(page, ".build-message"))[0] ?? "";
    };
    await until(frames, pointed).toMatch(/That land isn't yours yet|You need land first/);
    await press("Escape");
    await click(page, ".land-toggle", "Land");

    // The land it starts at is for sale, at a price it can pay.
    await clickSpots(page, frames, SPOTS, async () => (await texts(page, ".plot-card .buy-plot")).length > 0);
    const price = Number((await texts(page, ".plot-price"))[0]!.replace(/\D/g, ""));
    expect(price).toBeGreaterThan(20_000);
    expect(price).toBeLessThanOrEqual(150_000);
    await shot("plot");
    await click(page, ".buy-plot", "Buy for");
    await until(frames, () => texts(page, ".top-money")).toEqual([`€${(500_000 - price).toLocaleString("en")}`]);
    await until(frames, () => texts(page, ".land-list .field-row")).toHaveLength(1);
    expect(await texts(page, ".buy-plot")).toEqual([]);

    await press("b");
    await clickSpots(page, frames, SPOTS, async () => (await texts(page, ".plan-row")).length > 0);
    await shot("land-build");
});
