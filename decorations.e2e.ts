import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";

// The build menu's tabs and the cards of decorations, in the browser. What the tools build is checked in
// tests/decorations.node.ts.
test.use(pipelineWarnings);

const visible = (page: Page, selector: string) =>
    page.evaluate(
        (s) => [...document.querySelectorAll<HTMLElement>(s)].filter((n) => n.offsetParent).map((n) => n.innerText.replace(/\s+/g, " ").trim()),
        selector,
    );
const pick = (page: Page, selector: string, text: string) =>
    page.evaluate(([s, t]) => [...document.querySelectorAll<HTMLElement>(s!)].find((n) => n.textContent!.includes(t!))!.click(), [selector, text]);

test("a shortcut opens its tab, an area gets a card, and typing its name presses no shortcuts", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 2);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".build-bar");
    await page.goto("/?sandbox");
    await page.waitForSelector(".build-bar", { timeout: TIMEOUT.browser });
    // The game takes keys once its map stands.
    await expect.poll(async () => { await frames.run(); return page.evaluate(() => document.querySelector(".stats")?.textContent ?? ""); }, { timeout: TIMEOUT.browser }).toContain("%");
    const press = async (key: string) => {
        await page.keyboard.down(key);
        await frames.run();
        await page.keyboard.up(key);
        await frames.run();
    };
    expect(await visible(page, ".build-tab.active")).toEqual(["Ground"]);
    await press("h");
    expect(await visible(page, ".build-tab.active")).toEqual(["Fences"]);
    expect(await visible(page, ".build-tool.active")).toEqual(["Hedge H"]);

    // Another tab puts the hedge away.
    await pick(page, ".build-tab", "Ground");
    await pick(page, ".build-tool", "Asphalt");
    await frames.run();
    expect(await visible(page, ".build-tool.active")).toEqual(["Asphalt P"]);
    for (const [x, y] of [[300, 260], [420, 260], [420, 340]] as const) {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await frames.run();
        await page.mouse.up();
        await frames.run();
    }
    await press("Enter");
    expect(await visible(page, ".decor-card")).toHaveLength(1);

    const name = page.locator(".decor-card input");
    const value = () => name.evaluate((node: HTMLInputElement) => node.value);
    const seed = page.locator(".seed-row input, .panel input[type=text]").first();
    const before = await seed.evaluate((node: HTMLInputElement) => node.value);
    await name.evaluate((node: HTMLInputElement) => {
        node.focus();
        node.select();
    });
    for (const key of ["x", "r"]) await press(key);
    expect(await value()).toBe("xr");
    expect(await visible(page, ".build-tool.active")).toEqual([]);
    expect(await seed.evaluate((node: HTMLInputElement) => node.value)).toBe(before);
    await name.evaluate((node: HTMLInputElement) => node.blur());
    await pick(page, ".decor-card button", "Gravel");
    await frames.run();
    expect(await visible(page, ".decor-card button.active")).toEqual(["Gravel"]);
    expect(await value()).toBe("xr");
});
