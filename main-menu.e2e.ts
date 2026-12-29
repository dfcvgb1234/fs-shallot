import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, load, texts, until } from "./tests/browser-helpers";

// The main menu in the browser. What it does to the game is checked in src/main-menu.test.ts; the other checks start their games from it.
test.use(pipelineWarnings);

test("the main menu has only a new game and settings, and leads to a game and back", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 960, height: 540 });
    const frames = await holdFrames(page, ".dock");
    await load(page, frames);
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    const shows = (selector: string, expected: string[]) => until(frames, () => texts(page, selector)).toEqual(expected);
    const game = ".top-bar, .dock, .menu-button";

    expect(await texts(page, ".main-menu-title")).toEqual(["Farming Game"]);
    expect(await texts(page, ".main-menu button")).toEqual(["New game", "Settings"]);
    expect(await texts(page, game)).toEqual([]);
    await shot("main-menu");

    // Its settings have no farm to go back to and no map to replace.
    await click(page, ".main-menu-button", "Settings");
    await shows(".settings-tab", ["Graphics", "Audio", "Controls", "Gameplay", "Back"]);
    // There is no game yet whose difficulty it could be.
    await click(page, ".settings-tab", "Gameplay");
    await shows(".settings-tab.active", ["Gameplay"]);
    expect(await texts(page, ".difficulty-section select")).toEqual([]);
    expect(await texts(page, ".main-menu")).toEqual([]);
    await page.keyboard.press("Escape");
    await shows(".main-menu button", ["New game", "Settings"]);

    // Other land than the one behind the menu.
    await click(page, ".main-menu-button", "New game");
    await shows(".settings-tab", ["Back"]);
    await page.locator(".seed").fill("00000abc");
    // How hard it is is chosen here: a level, or each rule by itself.
    const land = page.locator(".settings-page:not([hidden])");
    const level = land.locator(".difficulty select");
    const rule = land.locator(".repossession input");
    expect([await level.inputValue(), await rule.isChecked()]).toEqual(["normal", true]);
    await level.selectOption("hard", { force: true });
    await rule.evaluate((input: HTMLInputElement) => input.click());
    await until(frames, () => level.inputValue()).toBe("custom");
    expect(await rule.isChecked()).toBe(false);
    await shot("new-game");
    await click(page, ".create", "Start farming");
    await until(frames, () => texts(page, game)).toHaveLength(3);
    expect(await texts(page, ".main-menu, .settings-window")).toEqual([]);
    expect((await texts(page, ".top-bar"))[0]).toContain("1 February, year 1");
    await shows(".speed.active", ["1×"]);
    await until(frames, async () => (await texts(page, ".top-bar"))[0]).toContain("350,000");
    await shot("new-farm");

    // Going back loses the farm, so it is asked for twice.
    await click(page, ".menu-button", "");
    await shows(".quit", ["Main menu"]);
    await click(page, ".quit", "Main menu");
    await shows(".quit", ["Sure? The farm is lost"]);
    await Promise.all([page.waitForNavigation({ waitUntil: "commit" }), click(page, ".quit", "Sure")]);
    await expect(page.locator(".main-menu-title")).toBeVisible({ timeout: TIMEOUT.browser });
});
