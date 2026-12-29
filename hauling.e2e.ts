import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, clickSpots, open, texts, until } from "./tests/browser-helpers";

// Reading a silo's store, buying seed at a seed silo and ordering at a market on their cards, hiring on a cabin's, and a mill's switches, in the browser. The shop is in parking.e2e.ts. The hauling itself is checked in
// tests/hauling.node.ts, and what workers do in src/workers/workers.test.ts.
test.use(pipelineWarnings);

test("a silo shows what it holds, a market takes an order, and a cabin a worker", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".build-bar");
    await open(page, frames, "/?sandbox");
    /** Put the building in hand down at the first of a few spots that takes it. */
    const place = (card: string, spots: readonly (readonly [number, number])[]) => clickSpots(page, frames, spots, async () => (await texts(page, card)).length > 0);
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".build-tab")].find((n) => n.textContent!.includes("Buildings"))!.click());
    await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".build-tool")].find((n) => n.textContent!.includes("Grain silo"))!.click());
    await frames.run();
    await place(".decor-card", [[600, 180], [620, 300], [420, 120], [560, 120], [600, 380], [340, 120]]);
    expect(await texts(page, ".silo-level")).toEqual(["0 of 300,000 L"]);

    // A market says what it pays, and takes an order.
    await click(page, ".build-tab", "Markets");
    await click(page, ".build-tool", "Market");
    await frames.run();
    await place(".grain-row", [[420, 380], [350, 400], [560, 380], [590, 330], [400, 200], [560, 200]]);
    // One price for every grain, and an order for the one picked.
    const grains = await texts(page, ".grain-row");
    expect(grains.map((row) => row.split(" ")[0])).toEqual(["Wheat", "Rye", "Barley", "Oats", "Maize", "Straw", "Hay"]);
    for (const row of grains) expect(row).toMatch(/^\w+ €(1,\d|\d)\d{2} [▲▼–] 0 (L|kg)$/);
    await click(page, ".grain-row", "Barley");
    await until(frames, () => texts(page, ".grain-row.active .grain-price")).toHaveLength(1);
    await until(frames, async () => (await texts(page, ".decor-card .card-section")).map((s) => s.toLowerCase())).toContain("sell barley");
    await page.evaluate(() => {
        document.querySelector<HTMLInputElement>(".market-amount")!.value = "12000";
        document.querySelector<HTMLElement>(".market-sell")!.click();
    });
    await until(frames, async () => (await texts(page, ".market-status"))[0]).toMatch(/^12,000 L still to sell · Buy a grain truck, or a grain trailer, to haul the grain$/);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/market-card.png` });
    await click(page, ".market-stop", "Stop");
    // Straw is weighed, and has trailers of its own.
    await click(page, ".grain-row", "Straw");
    await page.evaluate(() => document.querySelector<HTMLElement>(".market-keep")!.click());
    await until(frames, async () => (await texts(page, ".market-status"))[0]).toBe("Selling all there is · Buy a bale trailer in the shop");
    expect((await texts(page, ".grain-row.active"))[0]).toMatch(/selling · 0 kg$/);
    await click(page, ".market-stop", "Stop");
    await until(frames, () => texts(page, ".market-status")).toEqual([]);

    // A cabin is told how many workers to hire for what, and takes one by hand. The sandbox pays no wages.
    await click(page, ".build-tab", "Buildings");
    await click(page, ".build-tool", "Workers' cabin");
    await frames.run();
    await place(".wanted-row", [[480, 260], [340, 260], [480, 180], [520, 330], [640, 240], [420, 120], [340, 180]]);
    const wanted = (harvesting: number) => ["Cultivating − 0 +", "Sowing − 0 +", "Crop care − 0 +", `Harvesting − ${harvesting} +`];
    await until(frames, () => texts(page, ".wanted-row")).toEqual(wanted(0));
    await page.evaluate(() => document.querySelectorAll<HTMLElement>(".wanted-row")[3]!.querySelectorAll("button")[1]!.click());
    await until(frames, () => texts(page, ".wanted-row")).toEqual(wanted(1));
    expect(await texts(page, ".hire-worker")).toEqual(["Hire for 3 months · €0 a month"]);
    await click(page, ".hire-worker", "Hire");
    await until(frames, () => texts(page, ".worker-status")).toEqual(["Free · 3 months left"]);
    expect(await page.locator(".decor-card .delete").isDisabled()).toBe(true);
});

// A flat grain storage is divided on its card, a compartment kept for a grain, and its space is for loaders.
test("a flat grain storage is divided in compartments, and says what it takes to load from it", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 900, height: 640 });
    const frames = await holdFrames(page, ".build-bar");
    await open(page, frames, "/?sandbox");
    await click(page, ".build-tab", "Buildings");
    await click(page, ".build-tool", "Flat grain storage");
    await frames.run();
    await clickSpots(page, frames, [[540, 260], [400, 340], [640, 380], [300, 240], [460, 380], [680, 240], [380, 200], [520, 440]], async () => (await texts(page, ".compartment")).length > 0);
    const amounts = () => texts(page, ".compartment .stock-amount");
    expect(await amounts()).toEqual(["0 of 500,000 L"]);
    expect(await texts(page, ".storage-loader")).toEqual(["Buy a wheel loader, or a row-crop tractor with a front loader, to load grain from the flat grain storage."]);
    await click(page, ".storage-divide", "2");
    await until(frames, amounts).toEqual(["0 of 250,000 L", "0 of 250,000 L"]);
    // Two that are kept for a grain each can't become one.
    for (const [i, grain] of ["wheat", "barley"].entries()) await page.locator(".storage-grain").nth(i).selectOption(grain);
    await until(frames, () => page.locator(".storage-divide").first().isDisabled()).toBe(true);
    await until(frames, () => texts(page, ".storage-problem")).toEqual(["Not in 1: It takes 2 compartments of that size for the grain in it and what is kept free."]);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/flat-storage-card.png` });
    // What may be kept there is what loads.
    await click(page, ".bay-buy", "Buy");
    await until(frames, () => texts(page, ".shop-tile:not(.unsuited)")).toEqual(["Tractors 3 machines", "Loaders 1 machine"]);
    await click(page, ".shop-tile", "Loaders");
    await until(frames, () => texts(page, ".shop-view .card-title")).toEqual(["Wheel loader"]);
    await click(page, ".shop-buy", "Get it");
    await until(frames, () => texts(page, ".shop-bought")).toHaveLength(1);
    await click(page, ".shop-close", "×");
    await until(frames, () => texts(page, ".storage-loader")).toEqual(["Ready to load."]);
});

// A seed silo sells every crop's seed, in stock at once. In the sandbox it is free.
test("a seed silo sells seed until it is full", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".build-bar");
    await open(page, frames, "/?sandbox");
    await click(page, ".build-tab", "Buildings");
    await click(page, ".build-tool", "Seed silo");
    await frames.run();
    await clickSpots(page, frames, [[540, 220], [400, 300], [640, 330], [300, 200], [460, 330], [680, 200], [380, 160], [520, 400]], async () => (await texts(page, ".supply-row")).length > 0);
    const seeds = await texts(page, ".supply-row");
    expect(seeds.slice(0, 5).map((row) => row.split(" ")[0])).toEqual(["Wheat", "Rye", "Barley", "Oat", "Maize"]);
    await click(page, ".supply-row", "Rye seed");
    await until(frames, () => texts(page, ".supply-row.active .supply-stock")).toEqual(["0 L"]);
    await click(page, ".supply-buy", "Buy · €0");
    await until(frames, () => texts(page, ".supply-row.active .supply-stock")).toEqual(["1,000 L"]);
    await click(page, ".supply-most", "Fill up");
    await click(page, ".supply-buy", "Buy · €0");
    await until(frames, () => texts(page, ".silo-level")).toEqual(["10,000 of 10,000 L"]);
    await until(frames, () => texts(page, ".supply-status")).toEqual(["The seed silo is full."]);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/seed-silo-card.png` });
});

test("a grain mill says what it makes and what it lacks, is switched off and on, and a seed plant is set to a grain", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".build-bar");
    await open(page, frames, "/?sandbox");
    const place = (spots: readonly (readonly [number, number])[], card: string) => clickSpots(page, frames, spots, async () => (await texts(page, card)).length > 0);
    await click(page, ".build-tab", "Productions");
    await until(frames, () => texts(page, ".build-tool")).toEqual(["Seed plant", "Grain mill", "Dairy", "Spinnery", "Butcher"]);
    await click(page, ".build-tool", "Grain mill");
    await frames.run();
    await place([[600, 180], [620, 300], [420, 120], [560, 120], [600, 380], [340, 120]], ".production-status");
    expect(await texts(page, ".production-status")).toEqual(["Out of wheat, rye or oats"]);
    expect(await texts(page, ".production-problem")).toEqual(["There is no wheat, rye or oats in store"]);
    expect(await texts(page, ".stock-row")).toEqual(["Wheat 0 of 40,000 L", "Rye 0 of 40,000 L", "Oats 0 of 40,000 L", "Flour 0 of 20,000 kg"]);
    expect(await texts(page, ".bring-row label")).toEqual(["Keep wheat supplied", "Keep rye supplied", "Keep oats supplied"]);
    await click(page, ".production-switch", "Switch off");
    await until(frames, () => texts(page, ".production-status")).toEqual(["Switched off"]);
    await click(page, ".production-switch", "Switch on");
    await until(frames, () => texts(page, ".production-status")).toEqual(["Out of wheat, rye or oats"]);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/production-card.png` });

    await click(page, ".build-tool", "Seed plant");
    await frames.run();
    await place([[520, 300], [420, 380], [560, 380], [590, 330], [400, 200], [560, 200]], ".takes-row");
    await click(page, ".takes-row .button", "maize");
    await until(frames, () => texts(page, ".takes-row .active")).toEqual(["maize"]);
    expect(await texts(page, ".stock-row")).toEqual(["Maize 0 of 6,000 L", "Maize seed 0 of 6,000 L"]);
});
