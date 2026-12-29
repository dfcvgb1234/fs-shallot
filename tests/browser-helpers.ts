import type { holdFrames } from "@dylanebert/shallot/testing";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page } from "playwright/test";
import type {} from "../src/light-drawing";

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

/** Expect something of the page, running frames until it is so. */
export const until = <T>(frames: Frames, read: () => Promise<T>) =>
    expect.poll(async () => { await frames.run(); return read(); }, { timeout: TIMEOUT.browser, intervals: [0] });

/** Look at a machine in the open shop: its category first, if the shop is not there yet. */
export async function pickMachine(page: Page, frames: Frames, category: string, model: string) {
    await until(frames, () => texts(page, ".shop-window")).toHaveLength(1);
    if ((await texts(page, ".shop-window > .card-head .card-title"))[0] !== `Shop · ${category}`) {
        if ((await texts(page, ".shop-back")).length) await click(page, ".shop-back", "‹");
        await until(frames, () => texts(page, ".shop-tile")).not.toEqual([]);
        await click(page, ".shop-tile", category);
        await until(frames, () => texts(page, ".shop-window > .card-head .card-title")).toEqual([`Shop · ${category}`]);
    }
    await click(page, ".shop-item", model);
    await until(frames, () => texts(page, ".shop-view .card-title")).toEqual([model]);
}

/** Give the page the same random numbers, and so the same map, every time: on a random one the spots the checks click may be too steep. Call before navigating. */
const sameMap = (page: Page) =>
    page.addInitScript(() => {
        let state = 7;
        Math.random = () => (state = (state * 48271) % 2147483647) / 2147483647;
    });

/** Draw small and without shadows, several times faster without a GPU, unless pictures are wanted. startup.e2e.ts loads the page without this, and so checks the full drawing. */
const drawLightly = (page: Page) =>
    page.addInitScript(() => {
        globalThis.farmLightDrawing = true;
    });

/** Go without weather, which would stop harvests and take its share of the yields. weather.e2e.ts asks for it first, and keeps it. */
const calmly = (page: Page) =>
    page.addInitScript(() => {
        globalThis.farmWeather ??= false;
    });

/** Open the page and wait for its map, with the main menu in front unless it is the sandbox. */
export async function load(page: Page, frames: Frames, address = "/") {
    await sameMap(page);
    await calmly(page);
    if (!process.env.SHALLOT_CAPTURE_DIR) await drawLightly(page);
    await page.goto(address);
    await page.waitForSelector(".top-bar", { state: "attached", timeout: TIMEOUT.browser });
    await until(frames, () => page.evaluate(() => document.querySelector(".stats")?.textContent ?? "")).toContain("%");
    // The panels are there before the engine first runs, and it hears no keys until then.
    await until(frames, () => page.evaluate(() => document.querySelector(".fps")?.textContent ?? "")).toContain("ms avg");
}

/** Open the page, start a game from the main menu if there is one, on other land when a `seed` is given, and wait until it takes keys. */
export async function open(page: Page, frames: Frames, address = "/", seed = "") {
    await load(page, frames, address);
    if ((await texts(page, ".main-menu")).length) {
        await click(page, ".main-menu-button", "New game");
        await until(frames, () => texts(page, ".create")).toEqual(["Start farming"]);
        if (seed) await page.locator(".seed").fill(seed);
        await click(page, ".create", "Start");
    }
    await until(frames, () => texts(page, ".dock")).toHaveLength(1);
    return {
        async press(key: string) {
            await page.keyboard.down(key);
            await frames.run();
            await page.keyboard.up(key);
            await frames.run();
        },
    };
}

/** Spots around the middle of the map view, clear of the panels at small window sizes. */
export const SPOTS = [[480, 260], [420, 300], [330, 240], [560, 240], [420, 200], [340, 330], [560, 330]] as const;

/** Buy the piece of land the game starts at, and close the Land panel. Returns what it cost. */
export async function buyLand(page: Page, frames: Frames): Promise<number> {
    await until(frames, () => texts(page, ".land-panel")).toHaveLength(1);
    await clickSpots(page, frames, SPOTS, async () => (await texts(page, ".buy-plot")).length > 0);
    const price = Number((await texts(page, ".plot-price"))[0]!.replace(/\D/g, ""));
    await click(page, ".buy-plot", "Buy for");
    await until(frames, () => texts(page, ".land-list .field-row")).toHaveLength(1);
    await click(page, ".plot-card button", "×");
    await click(page, ".land-toggle", "Land");
    await until(frames, () => texts(page, ".land-panel, .plot-card")).toEqual([]);
    return price;
}

/** Click one spot after another on the map, until one did it. */
export async function clickSpots(page: Page, frames: Frames, spots: readonly (readonly [number, number])[], done: () => Promise<boolean>) {
    for (const [x, y] of spots) {
        await page.mouse.move(x, y);
        await frames.run();
        await page.mouse.down();
        await frames.run();
        await page.mouse.up();
        // A slow adapter takes several frames to get to a click, and the rules take their own time to answer it, however
        // fast the frames are. The next one must not come before that, or both would count.
        for (let quiet = 0; quiet < 8; ) {
            await frames.run();
            if (await done()) return;
            quiet = (await page.evaluate(() => globalThis.farmUnanswered?.() ?? false)) ? 0 : quiet + 1;
        }
    }
    throw new Error("no spot on the map took it");
}
