import type { holdFrames } from "@dylanebert/shallot/testing";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page } from "playwright/test";

type Frames = Awaited<ReturnType<typeof holdFrames>>;

/** What the visible elements say. */
export const texts = (page: Page, selector: string) =>
    page.evaluate(
        (s) => [...document.querySelectorAll<HTMLElement>(s)].filter((n) => n.offsetParent).map((n) => n.innerText.replace(/\s+/g, " ").trim()),
        selector,
    );

/** Click the first element that has some text. */
export const click = (page: Page, selector: string, text: string) =>
    page.evaluate(([s, t]) => [...document.querySelectorAll<HTMLElement>(s!)].find((n) => n.textContent!.includes(t!))!.click(), [selector, text]);

/** Open the game and wait for its map: it takes keys from then on. */
export async function open(page: Page, frames: Frames) {
    await page.goto("/");
    await page.waitForSelector(".top-bar", { timeout: TIMEOUT.browser });
    await expect
        .poll(async () => { await frames.run(); return page.evaluate(() => document.querySelector(".stats")?.textContent ?? ""); }, { timeout: TIMEOUT.browser })
        .toContain("%");
    return {
        async press(key: string) {
            await page.keyboard.down(key);
            await frames.run();
            await page.keyboard.up(key);
            await frames.run();
        },
    };
}

/** Click one spot after another on the map, until one did it. */
export async function clickSpots(page: Page, frames: Frames, spots: readonly (readonly [number, number])[], done: () => Promise<boolean>) {
    for (const [x, y] of spots) {
        await page.mouse.move(x, y);
        await frames.run();
        await page.mouse.down();
        await frames.run();
        await page.mouse.up();
        await frames.run();
        await frames.run();
        if (await done()) return;
    }
    throw new Error("no spot on the map took it");
}

/** Confirm the plan and let time run at full speed until all of it is built. */
export async function build(page: Page, frames: Frames) {
    await click(page, ".plan-confirm", "Confirm");
    await click(page, ".speed", "10×");
    await expect
        .poll(async () => { for (let i = 0; i < 10; i++) await frames.run(); return (await texts(page, ".construction, .plan-panel")).length; }, { timeout: TIMEOUT.browser * 4 })
        .toBe(0);
}
