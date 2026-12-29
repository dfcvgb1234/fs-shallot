import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, clickSpots, open, pickMachine, texts, until } from "./tests/browser-helpers";

// Working a field's soil from its card, in the browser. What the machines do is checked in tests/tillage.test.ts.
test.use(pipelineWarnings);

test("a harvested field's soil is worked from its card", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 4);
    await page.setViewportSize({ width: 960, height: 540 });
    const frames = await holdFrames(page, ".build-bar");
    const { press } = await open(page, frames, "/?sandbox");
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    const skip = async (months: number) => {
        await page.keyboard.press("F2");
        await page.keyboard.type(`skip ${months}`);
        await page.keyboard.press("Enter");
        await page.keyboard.press("F2");
        await frames.run();
    };
    const ground = async () => (await texts(page, ".stat-row")).filter((row) => row.startsWith("Ground"));
    await press("b");
    await clickSpots(page, frames, [[465, 330], [390, 330], [540, 330], [465, 375], [390, 285], [540, 285]], async () => (await texts(page, ".structure-card")).length > 0);
    for (const [category, model] of [["Combines", "Combine harvester"], ["Tractors", "Utility tractor"], ["Seedbed cultivators", "Seedbed cultivator 4 m"]] as const) {
        await click(page, ".bay-buy", "Buy");
        await pickMachine(page, frames, category, model);
        if (model.startsWith("Seedbed")) expect(await texts(page, ".shop-view .stat-row")).toContain("Next crop's yield +5%");
        await click(page, ".shop-buy", "Get it");
        await until(frames, () => texts(page, ".shop-bought")).toHaveLength(1);
        await click(page, ".shop-close", "×");
        await until(frames, async () => (await texts(page, ".bay-row")).some((row) => row.includes(model))).toBe(true);
    }
    await press("f");
    for (const [x, y] of [[450, 172], [540, 172], [540, 218], [450, 218]] as const) {
        await page.mouse.move(x, y);
        await frames.run();
        await page.mouse.down();
        await frames.run();
        await page.mouse.up();
        for (let i = 0; i < 3; i++) await frames.run();
    }
    await press("Enter");
    await until(frames, () => texts(page, ".crop-row")).toHaveLength(6);
    // New ground is ready: only a seedbed can make more of it.
    expect(await ground()).toEqual(["Ground Tilled"]);
    expect(await texts(page, ".till")).toEqual(["Prepare seedbed · +5%"]);
    await click(page, ".crop-row", "Oats");
    await until(frames, () => texts(page, ".sow")).toEqual(["Sow oats"]);
    await click(page, ".sow", "Sow oats");
    await until(frames, () => texts(page, ".harvest")).toHaveLength(1);
    // Sown in the sandbox it is ripe, and can still be given what a crop gets while it grows.
    const about = async (what: string) => (await texts(page, ".stat-row")).filter((row) => row.startsWith(what));
    await page.keyboard.press("F2");
    await page.keyboard.type("weeds 40");
    await page.keyboard.press("Enter");
    await page.keyboard.press("F2");
    await until(frames, () => about("Weeds")).toEqual([expect.stringContaining("On 40% of the ground")]);
    expect(await texts(page, ".treat")).toEqual(["Solid fertilizer · +15%", "Liquid fertilizer · +20%", "Herbicide"]);
    await shot("care-card");
    await click(page, ".treat", "Liquid fertilizer");
    await until(frames, () => about("Fertilizer")).toEqual(["Fertilizer Liquid · +20% yield"]);
    await click(page, ".treat", "Herbicide");
    await until(frames, () => texts(page, ".treat")).toEqual([]);
    await skip(0.2);
    await until(frames, () => about("Weeds")).toEqual([expect.stringMatching(/^Weeds Sprayed/)]);
    await click(page, ".harvest", "Harvest with combine");
    await skip(1);
    await until(frames, ground).toEqual(["Ground Stubble"]);
    expect(await texts(page, ".till")).toEqual(["Plough · +10%", "Cultivate · +5%", "Harrow · +3%"]);
    // The straw lies in rows, but there is nothing here to bale it with.
    expect((await texts(page, ".stat-row")).filter((row) => row.startsWith("Straw"))[0]).toMatch(/^Straw \d(\.\d)? t in rows$/);
    expect(await page.evaluate(() => document.querySelector<HTMLButtonElement>(".bale")!.disabled)).toBe(true);
    expect(await texts(page, ".field-hint")).toContain("Buy a baler in the shop.");
    await shot("stubble-card");
    // The sandbox has no harrow, and does without.
    await click(page, ".till", "Harrow");
    await until(frames, ground).toEqual(["Ground Harrowed · +3% yield"]);
    expect(await texts(page, ".till")).toEqual(["Prepare seedbed · +5%"]);
    await shot("worked-card");
    // For this it has a tool, and the field can't be sown meanwhile.
    await click(page, ".till", "Prepare seedbed");
    await until(frames, async () => (await texts(page, ".harvest-status"))[0]).toBe("Tractor fetching the seedbed cultivator…");
    expect(await texts(page, ".sow")).toEqual([]);
    expect(await page.evaluate(() => { const card = document.querySelector(".field-card:not([hidden])")!; return card.scrollWidth - card.clientWidth; })).toBe(0);
});
