import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";

// Buying a trailer and reading a silo's store on their cards, in the browser. The hauling itself is checked in
// tests/hauling.node.ts.
test.use(pipelineWarnings);

const texts = (page: Page, selector: string) =>
    page.evaluate(
        (s) => [...document.querySelectorAll<HTMLElement>(s)].filter((n) => n.offsetParent).map((n) => n.innerText.replace(/\s+/g, " ").trim()),
        selector,
    );
const shopItem = (page: Page, text: string) =>
    page.evaluate((t) => {
        const button = [...document.querySelectorAll<HTMLButtonElement>(".shop-item")].find((n) => n.textContent!.includes(t))!;
        return { disabled: button.disabled, title: button.title };
    }, text);
const buy = (page: Page, text: string) =>
    page.evaluate((t) => [...document.querySelectorAll<HTMLButtonElement>(".shop-item")].find((n) => n.textContent!.includes(t))!.click(), text);

test("a barn sells a trailer once it has a tractor, and a silo shows what it holds", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 2);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".build-bar");
    await page.goto("/?sandbox");
    await page.waitForSelector(".build-bar", { timeout: TIMEOUT.browser });
    await expect.poll(async () => { await frames.run(); return page.evaluate(() => document.querySelector(".stats")?.textContent ?? ""); }, { timeout: TIMEOUT.browser }).toContain("%");
    const press = async (key: string) => {
        await page.keyboard.down(key);
        await frames.run();
        await page.keyboard.up(key);
        await frames.run();
    };
    /** Put the building in hand down at the first of a few spots that takes it. */
    const place = async (card: string, spots: readonly (readonly [number, number])[]) => {
        for (const [x, y] of spots) {
            await page.mouse.move(x, y);
            await frames.run();
            await page.mouse.down();
            await frames.run();
            await page.mouse.up();
            await frames.run();
            if ((await texts(page, card)).length) return;
        }
        throw new Error("nowhere to build");
    };
    await press("b");
    await place(".structure-card", [[420, 300], [330, 240], [520, 240], [420, 200], [340, 330], [520, 330]]);
    expect(await shopItem(page, "Grain trailer")).toMatchObject({ disabled: true, title: "Buy a tractor to pull it first" });
    await buy(page, "Utility tractor");
    await frames.run();
    expect((await shopItem(page, "Grain trailer")).disabled).toBe(false);
    await buy(page, "Grain trailer");
    await frames.run();
    expect((await texts(page, ".bay-row"))[0]).toBe("1 Utility tractor + grain trailer Parked");
    expect((await shopItem(page, "Grain trailer")).disabled).toBe(true);
    expect((await texts(page, ".structure-card .card-section"))[0]!.toLowerCase()).toBe("bays · 1 of 4 used");
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/trailer-card.png` });

    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".build-tab")].find((n) => n.textContent!.includes("Buildings"))!.click());
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".build-tool")].find((n) => n.textContent!.includes("Grain silo"))!.click());
    await frames.run();
    await place(".decor-card", [[600, 180], [620, 300], [420, 120], [560, 120], [600, 380], [340, 120]]);
    expect(await texts(page, ".silo-level")).toEqual(["0 of 300,000 L"]);
});
