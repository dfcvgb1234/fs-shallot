import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, clickSpots, open, texts, until } from "./tests/browser-helpers";

// The path debugging labels and list, in the browser. The lines on the map and every waypoint's reason are
// checked in tests/hauling.node.ts.
test.use(pipelineWarnings);

test("the console's paths command labels each vehicle's waypoints on the map and lists what they are for", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 1280, height: 720 });
    const frames = await holdFrames(page, ".build-bar");
    const { press } = await open(page, frames, "/?sandbox");
    const corner = async (x: number, y: number) => {
        await page.mouse.move(x, y);
        await frames.run();
        await page.mouse.down();
        await frames.run();
        await page.mouse.up();
        for (let i = 0; i < 3; i++) await frames.run();
    };
    const command = async (line: string) => {
        await page.keyboard.press("F2");
        await page.keyboard.type(line);
        await page.keyboard.press("Enter");
        await page.keyboard.press("F2");
        await frames.run();
    };
    await press("b");
    await clickSpots(page, frames, [[620, 440], [520, 440], [720, 440], [620, 500], [520, 380], [720, 380]], async () => (await texts(page, ".structure-card")).length > 0);
    // Each into the first bay that is still empty.
    for (const model of ["Combine harvester", "Utility tractor"]) {
        await click(page, ".bay-buy", "Buy");
        await click(page, ".shop-item", model);
        await until(frames, () => texts(page, ".shop-view .card-title")).toEqual([model]);
        await click(page, ".shop-buy", "Get it");
        await until(frames, () => texts(page, ".shop-bought")).toHaveLength(1);
        await click(page, ".shop-close", "×");
        await until(frames, async () => (await texts(page, ".bay-row")).some((row) => row.includes(model))).toBe(true);
    }
    await press("f");
    for (const [x, y] of [[560, 220], [760, 220], [760, 320], [560, 320]] as const) await corner(x, y);
    await press("Enter");
    await until(frames, () => texts(page, ".crop-row")).toHaveLength(6);
    // Sown from the card: every crop is listed with its months, and the sandbox has it ripe at once.
    expect((await texts(page, ".crop-row"))[0]).toMatch(/^Winter wheat (Suits|Fair on|Poor on) this soil Sow Sep–Oct · harvest Aug–Sep [\d,]+ L\/ha$/);
    await click(page, ".crop-row", "Oats");
    await until(frames, () => texts(page, ".sow")).toEqual(["Sow oats"]);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/crop-card.png` });
    await click(page, ".sow", "Sow oats");
    await until(frames, () => texts(page, ".harvest")).toEqual(["Harvest with combine"]);
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/harvest-card.png` });
    await click(page, ".harvest", "Harvest with combine");

    expect(await texts(page, ".path-panel")).toEqual([]);
    await command("paths on");
    await until(frames, async () => (await texts(page, ".path-step")).length).toBeGreaterThan(0);
    const steps = await texts(page, ".path-step");
    expect(steps[0]).toMatch(/^1 Drive out of bay 1 \d+ m$/);
    expect(steps.some((s) => s.includes("Enter Field 1"))).toBe(true);
    expect(steps.some((s) => s.includes("Cut lane 1 of"))).toBe(true);
    expect(steps[steps.length - 1]).toContain("Reverse into place at bay 1");
    const summaries = await texts(page, ".path-summary");
    expect(summaries[0]).toMatch(/^Harvesting Field 1 · \d+ km\/h · waypoint 1 of \d+$/);
    expect(summaries[1]).toBe("Parked");
    const labels = await texts(page, ".path-label");
    expect(labels[0]).toBe("1 · Drive out of bay 1");
    expect(labels.length).toBeGreaterThan(3);
    // The list and the field's card stand one above the other.
    const [list, card] = await page.evaluate(() => [".path-panel", ".field-card:not([hidden])"].map((s) => document.querySelector(s)!.getBoundingClientRect().toJSON()));
    expect(list.bottom).toBeLessThan(card.top);
    // Off again the same way.
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/path-labels.png` });
    await command("paths off");
    expect(await texts(page, ".path-label")).toEqual([]);
    expect(await texts(page, ".path-panel")).toEqual([]);
});
