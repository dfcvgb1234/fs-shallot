import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";
import { load, until } from "./tests/browser-helpers";

// The soundtrack in the browser. Which song comes next and which engines are heard is checked in src/sound/sound.test.ts.
test.use(pipelineWarnings);

test("the soundtrack starts with the first click, and goes on with another song when one ends", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 2);
    await page.addInitScript(() => {
        const Original = window.Audio;
        window.Audio = class extends Original {
            constructor() {
                super();
                (window as any).soundtrack = this;
            }
        };
    });
    const frames = await holdFrames(page, ".dock");
    await load(page, frames);
    const song = (page: Page) =>
        page.evaluate(() => {
            const { src, currentTime, paused } = (window as any).soundtrack as HTMLAudioElement;
            return { name: src.split("/").at(-1)!, playing: !paused && currentTime > 0 };
        });

    await page.mouse.click(5, 5);
    await expect.poll(async () => (await song(page)).playing).toBe(true);
    const first = (await song(page)).name;
    await page.evaluate(() => {
        const audio = (window as any).soundtrack as HTMLAudioElement;
        audio.currentTime = audio.duration - 0.2;
    });
    await expect.poll(async () => (await song(page)).name).not.toBe(first);
    await expect.poll(async () => (await song(page)).playing).toBe(true);

    // The menu makes it quieter at once.
    const volume = () => page.evaluate(() => ((window as any).soundtrack as HTMLAudioElement).volume);
    const before = await volume();
    expect(before).toBeGreaterThan(0);
    await page.getByLabel("Music").evaluate((input: HTMLInputElement) => {
        input.value = "0";
        input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await until(frames, volume).toBe(0);

    for (const sound of ["tractor", "combine"]) expect((await page.request.get(`/sounds/${sound}.mp3`)).headers()["content-type"]).toContain("audio");
});
