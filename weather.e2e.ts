import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, open, texts, until } from "./tests/browser-helpers";

// The weather in the top bar and the report in the dock, in the browser. The rules are checked in src/weather/*.test.ts, and
// how it looks and stops a combine in tests/weather.node.ts.
test.use(pipelineWarnings);

test("the top bar shows today's weather, and the report the days ahead", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 2);
    // The other checks go without weather.
    await page.addInitScript(() => {
        globalThis.farmWeather = true;
    });
    await page.setViewportSize({ width: 1100, height: 640 });
    const frames = await holdFrames(page, ".top-bar");
    const { press } = await open(page, frames);
    await press("Space");
    const run = async (text: string) => {
        await page.keyboard.press("Backquote");
        await page.locator(".console-input").fill(text);
        await page.keyboard.press("Enter");
        await page.keyboard.press("Backquote");
    };

    expect(await texts(page, ".dock-button")).toEqual(["Build L", "Fields", "Machines", "Land", "Overlays", "Contracts", "Bank", "Weather", "Shop V", "Plan"]);
    expect((await texts(page, ".top-weather"))[0]).toMatch(/^−?\d+°$/);
    await run("weather rain");
    await until(frames, () => page.evaluate(() => document.querySelector<HTMLElement>(".top-weather")!.title)).toMatch(/^Rain, −?\d+°, \d+ mm/);

    // The sign opens the report: today and a week, the first days for sure.
    await click(page, ".top-weather", "°");
    await until(frames, () => texts(page, ".weather-panel")).toHaveLength(1);
    const days = await texts(page, ".weather-day");
    expect(days).toHaveLength(8);
    expect(days[0]).toMatch(/^Today −?\d+° \d+ mm$/);
    expect(await texts(page, ".weather-day.unsure")).toHaveLength(4);
    for (const day of await texts(page, ".weather-day.unsure")) expect(day).toMatch(/^\d+ \w{3} ~−?\d+° \d+% (rain|snow)$/);
    expect((await texts(page, ".weather-panel .card-head"))[0]).toMatch(/^Weather Rain, /);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/weather-panel.png` });

    // It follows what the weather becomes, and the dock's button closes it.
    await run("weather frost");
    await until(frames, async () => (await texts(page, ".weather-day"))[0]).toMatch(/^Today −\d+° –$/);
    await click(page, ".dock-button", "Weather");
    await until(frames, () => texts(page, ".weather-panel")).toEqual([]);

    // Without weather there is no sign and no report.
    await run("weather off");
    await until(frames, () => texts(page, ".top-weather")).toEqual([]);
    expect(await texts(page, ".dock-button")).not.toContain("Weather");
});
