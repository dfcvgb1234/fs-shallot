import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, open, texts, until } from "./tests/browser-helpers";

// The menu under Esc and the dock, in the browser. What each choice does is checked in src/settings.test.ts.
test.use(pipelineWarnings);

test("the screen starts clear, and Esc opens a menu that holds the game, the graphics choices and a new map", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 4);
    await page.setViewportSize({ width: 1280, height: 720 });
    const frames = await holdFrames(page, ".dock");
    const { press } = await open(page, frames);
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    const shows = (selector: string, expected: string[]) => until(frames, () => texts(page, selector)).toEqual(expected);
    const active = () => texts(page, ".settings-tab.active");

    // A new farm needs land, so that panel is open.
    await until(frames, () => texts(page, ".land-panel")).toHaveLength(1);
    await press("Escape");
    await until(frames, () => texts(page, ".land-panel")).toEqual([]);

    // Only the top bar, the dock and the menu's button are on the map.
    expect(await texts(page, ".sheet, .field-card, .build-bar, .plan-panel, .slider")).toEqual([]);
    expect(await texts(page, ".dock-button")).toEqual(["Build L", "Fields", "Machines", "Land", "Overlays", "Contracts", "Bank", "Shop V", "Plan"]);
    await shot("play");

    // An open panel takes the first Esc, the menu the next.
    await click(page, ".dock-button", "Fields");
    await until(frames, () => texts(page, ".fields-panel")).toHaveLength(1);
    await press("Escape");
    await shows(".fields-panel", []);
    expect(await texts(page, ".settings-window")).toEqual([]);
    await press("Escape");
    await until(frames, () => texts(page, ".settings-window")).toHaveLength(1);
    await shows(".speed.active", ["❚❚"]);
    expect(await active()).toEqual(["Graphics"]);
    await shot("menu-graphics");

    // The game's keys rest.
    await press("v");
    await press("l");
    expect(await texts(page, ".shop-window, .build-bar")).toEqual([]);

    await click(page, ".settings-tab", "Controls");
    await until(frames, active).toEqual(["Controls"]);
    await shot("menu-controls");

    // A new map is only drafted until it is asked for twice.
    await click(page, ".settings-tab", "New map");
    await until(frames, active).toEqual(["New map"]);
    const stats = () => page.locator(".stats").textContent();
    const before = await stats();
    await page.locator(".seed").fill("00000abc");
    await page.evaluate(() => {
        const slider = document.querySelector<HTMLInputElement>(".section .slider input")!;
        slider.value = "0";
        slider.dispatchEvent(new Event("input", { bubbles: true }));
    });
    for (let i = 0; i < 5; i++) await frames.run();
    expect(await stats()).toBe(before);
    await shot("menu-map");
    await click(page, ".create", "Create map");
    await shows(".create", ["Sure? Create it"]);
    expect(await stats()).toBe(before);
    // It is a new game: the page starts over, on the new land and past the main menu.
    await Promise.all([page.waitForNavigation({ waitUntil: "commit" }), click(page, ".create", "Create it")]);
    await page.waitForSelector(".top-bar", { state: "attached", timeout: TIMEOUT.browser });
    await until(frames, () => texts(page, ".dock")).toHaveLength(1);
    await until(frames, stats).toContain("%");
    expect(await stats()).not.toBe(before);
    expect(await texts(page, ".main-menu")).toEqual([]);
    await shows(".speed.active", ["1×"]);

    // Esc closes the menu too, and the graphics choices are there after a reload.
    await click(page, ".menu-button", "");
    await until(frames, () => texts(page, ".settings-window")).toHaveLength(1);
    // The menu shows the land there is once it is open: it is the one that was asked for.
    await click(page, ".settings-tab", "New map");
    await until(frames, () => page.evaluate(() => document.querySelector<HTMLInputElement>(".seed")!.value)).toBe("00000abc");
    await click(page, ".settings-tab", "Graphics");
    await page.getByLabel("Depth of field", { exact: true }).evaluate((node: HTMLInputElement) => node.click());
    await page.getByLabel("Resolution").evaluate((node: HTMLInputElement) => {
        node.value = "75";
        node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await page.getByLabel("Shadows", { exact: true }).selectOption("soft", { force: true });
    await page.getByLabel("Show frames per second").evaluate((node: HTMLInputElement) => node.click());
    await until(frames, () => texts(page, ".fps")).toHaveLength(1);
    await press("Escape");
    await shows(".settings-window", []);
    await frames.run();
    const stored = await page.evaluate(() => localStorage.getItem("farm-graphics"));
    expect(JSON.parse(stored!)).toMatchObject({ depthOfField: false, resolution: 0.75, shadows: "soft", fps: true });
    await open(page, frames);
    expect(await texts(page, ".fps")).toHaveLength(1);
    expect(await page.getByLabel("Depth of field", { exact: true }).isChecked()).toBe(false);
    expect(await page.getByLabel("Resolution").inputValue()).toBe("75");
    expect(await page.getByLabel("Shadows", { exact: true }).inputValue()).toBe("soft");
});
