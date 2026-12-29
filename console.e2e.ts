import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, open, texts, until } from "./tests/browser-helpers";

// The console's window and keys. What each command does is checked in src/console/console.test.ts.
test.use(pipelineWarnings);

test("the console opens over the top, runs what is typed, and keeps it from the game", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 1280, height: 720 });
    const frames = await holdFrames(page, ".build-bar");
    const { press } = await open(page, frames, "/?sandbox");
    const input = page.locator(".console-input");
    const tools = () => page.locator(".build-tools:not(.road-shapes) .build-tool.active").count();

    await press("v");
    expect(await texts(page, ".path-panel")).toEqual([]);
    // It opens the shop, which would cover the map.
    await press("v");
    await until(frames, () => texts(page, ".shop-window")).toEqual([]);

    // The page itself takes the console's keys; frames are only needed for what the game then shows.
    const { keyboard } = page;
    await keyboard.press("Backquote");
    await expect(input).toBeFocused();
    expect(await input.inputValue()).toBe("");
    expect(await page.locator(".console").boundingBox()).toMatchObject({ x: 0, y: 0, width: 1280 });

    // Letters that are shortcuts reach the text and not the game.
    await press("f");
    expect(await input.inputValue()).toBe("f");
    expect(await tools()).toBe(0);
    await input.fill("pat");
    await keyboard.press("Tab");
    expect(await input.inputValue()).toBe("paths ");
    await keyboard.type("on");
    await keyboard.press("Enter");
    expect(await texts(page, ".console-output > *")).toEqual(["> paths on", "Vehicle paths and waypoints: on"]);
    await keyboard.press("ArrowUp");
    expect(await input.inputValue()).toBe("paths on");
    for (const line of ["dof off", "fps on", "help"]) {
        await input.fill(line);
        await keyboard.press("Enter");
    }
    await frames.run();
    expect(await texts(page, ".path-panel")).toHaveLength(1);
    expect(await texts(page, ".fps")).toHaveLength(1);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/console.png` });

    // The mouse can point at the map while the console is open.
    await page.mouse.move(400, 500);
    await frames.run();
    await input.fill("where");
    await keyboard.press("Enter");
    await until(frames, async () => (await texts(page, ".console-output > *")).at(-4)).toMatch(/^Under the mouse: -?\d+ -?\d+$/);

    await keyboard.press("Escape");
    expect(await texts(page, ".console")).toEqual([]);
    await press("f");
    expect(await tools()).toBe(1);

    // In another text box the key is a letter like any other.
    await press("Escape");
    await click(page, ".menu-button", "");
    await click(page, ".settings-tab", "Graphics");
    // The menu shows what the console changed.
    await until(frames, () => texts(page, ".settings-page")).toHaveLength(1);
    expect(await page.getByLabel("Depth of field", { exact: true }).isChecked()).toBe(false);
    await click(page, ".settings-tab", "New map");
    await until(frames, () => page.locator(".seed").isVisible()).toBe(true);
    await page.locator(".seed").focus();
    await keyboard.press("Backquote");
    expect(await texts(page, ".console")).toEqual([]);
});
