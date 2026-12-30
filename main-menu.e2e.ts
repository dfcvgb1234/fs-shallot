import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { readFileSync } from "node:fs";
import { contentsOf } from "./src/sim/save-file";
import { buyLand, click, load as open, texts, until } from "./tests/browser-helpers";

// The main menu in the browser. What it does to the game is checked in src/main-menu.test.ts; the other checks start their games from it.
test.use(pipelineWarnings);

test("the main menu leads to a new game, and back to the farms that were saved", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 6);
    await page.setViewportSize({ width: 960, height: 540 });
    const frames = await holdFrames(page, ".dock");
    await open(page, frames);
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    const shows = (selector: string, expected: string[]) => until(frames, () => texts(page, selector)).toEqual(expected);
    const game = ".top-bar, .dock, .menu-button";

    expect(await texts(page, ".main-menu-title")).toEqual(["Farming Game"]);
    expect(await texts(page, ".main-menu button")).toEqual(["New game", "Load game", "Settings"]);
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
    await shows(".main-menu button", ["New game", "Load game", "Settings"]);

    // There is nothing to load yet but a file.
    await click(page, ".main-menu-button", "Load game");
    await shows(".settings-tab", ["Back"]);
    await until(frames, async () => (await texts(page, ".settings-page"))[0]).toContain("There are no saved farms yet.");
    await page.keyboard.press("Escape");
    await shows(".main-menu button", ["New game", "Load game", "Settings"]);

    // Other land than the one behind the menu.
    await click(page, ".main-menu-button", "New game");
    await shows(".settings-tab", ["Back"]);
    await page.locator(".seed").fill("00000abc");
    expect(await page.locator(".farm-name").inputValue()).toBe("Farm 1");
    await page.locator(".farm-name").fill("Hill Farm");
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

    // What was done is there again after a visit to the main menu.
    await buyLand(page, frames);
    const balance = async () => /[\d,]{6,}/.exec((await texts(page, ".top-bar"))[0]!)![0];
    const left = await balance();
    expect(left).not.toBe("350,000");
    const saves = () => texts(page, ".save-name");
    await click(page, ".menu-button", "");
    await click(page, ".settings-tab", "Saves");
    await until(frames, () => texts(page, ".save-as")).toHaveLength(1);
    await page.locator(".save-as").fill("First field");
    await page.locator(".save-as").press("Enter");
    await until(frames, saves).toEqual(["First field"]);
    await until(frames, async () => (await texts(page, ".saves-told"))[0]).toBe("Saved as First field.");
    await shot("saves");

    /** The page is loaded again, and there once it has a menu or a farm. */
    const again = async (act: () => Promise<unknown>, there: string) => {
        await Promise.all([page.waitForNavigation({ waitUntil: "commit" }), act()]);
        await expect.poll(async () => { await frames.run().catch(() => {}); return page.locator(there).isVisible(); }, { timeout: TIMEOUT.browser, intervals: [100] }).toBe(true);
    };
    await again(() => click(page, ".quit", "Main menu"), ".resume-farm");
    expect((await texts(page, ".resume-farm"))[0]).toMatch(/^Continue Hill Farm, 1 February, year 1$/);
    await shot("continue");
    await again(() => click(page, ".resume-farm", "Continue"), ".top-bar");
    expect(await texts(page, ".main-menu, .settings-window, .land-panel")).toEqual([]);
    await until(frames, balance).toBe(left);
    // It waits for the player.
    await shows(".speed.active", ["❚❚"]);
    await shot("continued");

    // The one the game made on the way out is there too. A file of it can be loaded again, also once it is gone here.
    await click(page, ".menu-button", "");
    await click(page, ".settings-tab", "Saves");
    await until(frames, saves).toEqual(["Saved by the game", "First field"]);
    const [file] = await Promise.all([page.waitForEvent("download"), page.locator(".save-row:last-child .download-save").click()]);
    expect(file.suggestedFilename()).toBe("Hill Farm - First field - 1 February, year 1.farm.json");
    const text = readFileSync(await file.path(), "utf8");
    expect(contentsOf(text)).toMatchObject({ about: { farmName: "Hill Farm", name: "First field", machines: 0 }, damaged: {}, missing: [] });
    const remove = page.locator(".save-row:last-child .delete-save");
    await remove.click();
    await until(frames, () => remove.innerText()).toBe("Sure?");
    await remove.click();
    await until(frames, saves).toEqual(["Saved by the game"]);
    const load = (name: string, content: string) => page.locator(".load-file input").setInputFiles({ name, mimeType: "application/json", buffer: Buffer.from(content) });
    await load("broken.json", text.replace('"balance":', '"balance":1'));
    await until(frames, async () => (await texts(page, ".saves-told"))[0]).toBe("The file is damaged: Money is not whole.");
    await again(() => load("mine.json", text), ".top-bar");
    await until(frames, balance).toBe(left);
    await click(page, ".menu-button", "");
    await click(page, ".settings-tab", "Saves");
    await until(frames, async () => (await saves()).filter((name) => name === "First field")).toHaveLength(1);
});
