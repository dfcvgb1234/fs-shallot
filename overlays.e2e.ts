import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";
import { buyLand, click, clickSpots, open, SPOTS, texts, until } from "./tests/browser-helpers";

// Sampling the soil and laying it over the map, in the browser. What a sample takes is checked in
// src/countryside/samples.test.ts, and what the map shows in src/overlays/overlays.test.ts and tests/overlays.node.ts.
test.use(pipelineWarnings);

const rows = async (page: Page, label: string) => (await texts(page, ".stat-row")).filter((row) => row.startsWith(label));

const shot = async (page: Page, name: string) => {
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
};

/** Go ahead in time, in a small picture: a frame gets through ten of the 900 seconds in a month, and takes a software adapter seconds. */
async function skip(page: Page, frames: Awaited<ReturnType<typeof holdFrames>>, months: number): Promise<void> {
    await page.keyboard.press("F2");
    await page.keyboard.type(`skip ${months}`);
    await page.keyboard.press("Enter");
    await page.keyboard.press("F2");
    await page.setViewportSize({ width: 320, height: 200 });
    for (let i = 0; i < months * 90 + 1; i++) await frames.run();
    await page.setViewportSize({ width: 960, height: 600 });
}

test("the soil of the player's land is unknown until it is sampled, and then shows on the map", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 5);
    await page.setViewportSize({ width: 960, height: 600 });
    const frames = await holdFrames(page, ".dock");
    await open(page, frames);
    const money = async () => Number((await texts(page, ".top-money"))[0]!.replace(/\D/g, ""));

    // Land for sale tells about its soil; one's own has to be sampled.
    await until(frames, () => texts(page, ".land-panel")).toHaveLength(1);
    await clickSpots(page, frames, SPOTS, async () => (await texts(page, ".buy-plot")).length > 0);
    expect(await rows(page, "Fertility")).toHaveLength(1);
    await click(page, ".buy-plot", "Buy for");
    await until(frames, () => texts(page, ".plot-card .take-sample")).toHaveLength(1);
    expect(await rows(page, "Fertility")).toEqual([]);
    expect(await rows(page, "Soil")).toEqual(["Soil Not known yet"]);
    await shot(page, "plot-unsampled");
    const before = await money();
    await click(page, ".plot-card .take-sample", "Sample the soil of plot");
    await until(frames, () => rows(page, "Soil sample")).toEqual(["Soil sample Results in 7 days"]);
    expect(before - (await money())).toBeGreaterThan(300);
    await until(frames, () => texts(page, ".land-list .tag")).toEqual(["At the lab"]);
    await click(page, ".overlays-toggle", "Overlays");
    await until(frames, async () => (await texts(page, ".overlay-hint"))[0] ?? "").toContain("at the laboratory");
    await skip(page, frames, 0.24);
    await until(frames, () => rows(page, "Fertility")).toHaveLength(1);

    // Its map, with a key to the colors and what is under the mouse.
    expect(await texts(page, ".overlay-choice")).toEqual(["None", "Soil types", "Winter wheat", "Rye", "Barley", "Oats", "Maize", "Grass"]);
    await click(page, ".soil-map", "Show the soil types");
    await until(frames, async () => (await texts(page, ".overlay-legend .land-key")).length).toBeGreaterThan(0);
    await page.mouse.move(480, 260);
    await until(frames, async () => (await texts(page, ".overlay-here"))[0] ?? "").toMatch(/^Under the mouse: /);
    expect(await texts(page, ".overlay-legend .land-key")).toContain((await texts(page, ".overlay-here"))[0]!.replace("Under the mouse: ", ""));
    await shot(page, "overlay-soil-types");
    await click(page, ".overlay-choice", "Oats");
    await until(frames, async () => (await texts(page, ".overlay-here"))[0] ?? "").toMatch(/^Under the mouse: \d+% of the best yield$/);
    expect(await texts(page, ".ramp")).toEqual(["Poor · 40% Best · 100%"]);
    await shot(page, "overlay-crop");
});

test("a field on unsampled land doesn't tell which crop does best, and has the button for a sample", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 8);
    await page.setViewportSize({ width: 960, height: 600 });
    const frames = await holdFrames(page, ".dock");
    const { press } = await open(page, frames);
    await buyLand(page, frames);
    // A field takes a tractor and a plough, and those a place to be kept.
    await press("b");
    await clickSpots(page, frames, [[330, 240], [420, 340], [560, 340], [600, 240]], async () => (await texts(page, ".plan-row")).length > 0);
    await click(page, ".plan-confirm", "Confirm");
    await until(frames, () => texts(page, ".construction .plan-row")).toHaveLength(1);
    await press("v");
    for (const model of ["Utility tractor", "Four-furrow plough"]) {
        await click(page, ".shop-item", model);
        await until(frames, () => texts(page, ".shop-view .card-title")).toEqual([model]);
        await click(page, ".shop-buy", "Buy");
        await until(frames, async () => (await texts(page, ".shop-bought"))[0] ?? "").toContain(model);
    }
    await click(page, ".shop-close", "×");
    await until(frames, () => texts(page, ".shop-window")).toEqual([]);
    // Two of them, so that the second has to wait for the tractor.
    for (const [n, left] of [450, 490].entries()) {
        await press("f");
        await until(frames, () => texts(page, ".build-message")).toEqual(["Buy a tractor and a plough in the shop"]);
        for (const [x, y] of [[left, 225], [left + 30, 225], [left + 30, 275], [left, 275]] as const) {
            await page.mouse.move(x, y);
            await frames.run();
            await page.mouse.down();
            await frames.run();
            await page.mouse.up();
            await frames.run();
        }
        await press("Enter");
        await until(frames, () => texts(page, ".plan-panel:not(.construction) .plan-row")).toHaveLength(n + 1);
    }
    // Drawn, they stay in the plan until the machines are there.
    await until(frames, () => texts(page, ".plan-problem")).toEqual(["A field has to be ploughed. Buy a tractor and a plough in the shop"]);
    await skip(page, frames, 2.1);
    await until(frames, () => texts(page, ".plan-problem")).toEqual([]);
    expect((await texts(page, ".plan-panel:not(.construction) .plan-row"))[0]).toContain("Ploughed by your tractor");
    await click(page, ".plan-confirm", "Confirm");
    await click(page, ".fields-toggle", "Fields");
    await until(frames, () => texts(page, ".field-row")).toHaveLength(2);
    await page.evaluate(() => document.querySelectorAll<HTMLElement>(".field-row .field-name")[1]!.click());
    await until(frames, async () => (await texts(page, ".harvest-status"))[0]).toBe("Waiting for a free worker, tractor and plough…");
    await click(page, ".cancel-tilling", "Cancel");
    // It can be ploughed another time, and not be sown before.
    await until(frames, () => rows(page, "Ground")).toEqual(["Ground Unploughed"]);
    expect(await texts(page, ".till")).toEqual(["Plough · +10%"]);
    await until(frames, () => texts(page, ".crop-row")).toHaveLength(6);
    expect((await texts(page, ".crop-yield, .crop-row .fit")).join("")).toBe("");
    expect(await rows(page, "Texture")).toEqual([]);
    await shot(page, "field-unsampled");
    await click(page, ".field-card:not([hidden]) .take-sample", "Sample the soil of plot");
    await until(frames, () => rows(page, "Soil sample")).toEqual(["Soil sample Results in 7 days"]);
});
