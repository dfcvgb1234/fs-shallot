import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";
import { click, clickSpots, open, texts, until } from "./tests/browser-helpers";

// Buying a trailer and reading a silo's store on their cards, in the browser. The hauling itself is checked in
// tests/hauling.node.ts.
test.use(pipelineWarnings);

const shopItem = (page: Page, text: string) =>
    page.evaluate((t) => {
        const button = [...document.querySelectorAll<HTMLButtonElement>(".shop-item")].find((n) => n.textContent!.includes(t))!;
        return { disabled: button.disabled, title: button.title };
    }, text);
const buy = (page: Page, text: string) =>
    page.evaluate((t) => [...document.querySelectorAll<HTMLButtonElement>(".shop-item")].find((n) => n.textContent!.includes(t))!.click(), text);

test("a barn sells a trailer once it has a tractor, a silo shows what it holds, and a market takes an order", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".build-bar");
    const { press } = await open(page, frames, "/?sandbox");
    /** Put the building in hand down at the first of a few spots that takes it. */
    const place = (card: string, spots: readonly (readonly [number, number])[]) => clickSpots(page, frames, spots, async () => (await texts(page, card)).length > 0);
    await press("b");
    await place(".structure-card", [[420, 300], [330, 240], [520, 240], [420, 200], [340, 330], [520, 330]]);
    expect(await shopItem(page, "Grain trailer")).toMatchObject({ disabled: true, title: "Buy a tractor to pull it first" });
    await buy(page, "Utility tractor");
    await until(frames, async () => (await shopItem(page, "Grain trailer")).disabled).toBe(false);
    await buy(page, "Grain trailer");
    await until(frames, async () => (await texts(page, ".bay-row"))[0]).toBe("1 Utility tractor + grain trailer Parked");
    expect((await shopItem(page, "Grain trailer")).disabled).toBe(true);
    expect((await texts(page, ".structure-card .card-section"))[0]!.toLowerCase()).toBe("bays · 1 of 4 used");
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/trailer-card.png` });

    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".build-tab")].find((n) => n.textContent!.includes("Buildings"))!.click());
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".build-tool")].find((n) => n.textContent!.includes("Grain silo"))!.click());
    await frames.run();
    await place(".decor-card", [[600, 180], [620, 300], [420, 120], [560, 120], [600, 380], [340, 120]]);
    expect(await texts(page, ".silo-level")).toEqual(["0 of 300,000 L"]);

    // A market says what it pays, and takes an order.
    await click(page, ".build-tab", "Markets");
    await click(page, ".build-tool", "Market");
    await frames.run();
    await place(".grain-row", [[420, 380], [350, 400], [560, 380], [590, 330], [400, 200], [560, 200]]);
    // One price for every grain, and an order for the one picked.
    const grains = await texts(page, ".grain-row");
    expect(grains.map((row) => row.split(" ")[0])).toEqual(["Wheat", "Rye", "Barley", "Oats", "Maize"]);
    for (const row of grains) expect(row).toMatch(/^\w+ €(1,\d|\d)\d{2} [▲▼–] 0 L$/);
    await click(page, ".grain-row", "Barley");
    await until(frames, () => texts(page, ".grain-row.active .grain-price")).toHaveLength(1);
    expect((await texts(page, ".decor-card .card-section")).map((s) => s.toLowerCase())).toContain("sell barley");
    await page.evaluate(() => {
        document.querySelector<HTMLInputElement>(".market-amount")!.value = "12000";
        document.querySelector<HTMLElement>(".market-sell")!.click();
    });
    await until(frames, async () => (await texts(page, ".market-status"))[0]).toMatch(/^12,000 L still to sell · There is no barley in the silos$/);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/market-card.png` });
    await click(page, ".market-stop", "Stop");
    await until(frames, () => texts(page, ".market-status")).toEqual([]);
});
