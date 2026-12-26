import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";
import { until } from "./tests/browser-helpers";

// The path debugging labels and list, in the browser. The lines on the map and every waypoint's reason are
// checked in tests/hauling.node.ts.
test.use(pipelineWarnings);

const texts = (page: Page, selector: string) =>
    page.evaluate(
        (s) => [...document.querySelectorAll<HTMLElement>(s)].filter((n) => n.offsetParent).map((n) => n.innerText.replace(/\s+/g, " ").trim()),
        selector,
    );
const pick = (page: Page, selector: string, text: string) =>
    page.evaluate(([s, t]) => [...document.querySelectorAll<HTMLElement>(s!)].find((n) => n.textContent!.includes(t!))!.click(), [selector, text]);

test("V labels each vehicle's waypoints on the map and lists what they are for", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 1280, height: 720 });
    const frames = await holdFrames(page, ".build-bar");
    await page.goto("/?sandbox");
    await page.waitForSelector(".build-bar", { timeout: TIMEOUT.browser });
    await expect.poll(async () => { await frames.run(); return page.evaluate(() => document.querySelector(".stats")?.textContent ?? ""); }, { timeout: TIMEOUT.browser }).toContain("%");
    const press = async (key: string) => {
        await page.keyboard.down(key);
        await frames.run();
        await page.keyboard.up(key);
        await frames.run();
    };
    const click = async (x: number, y: number) => {
        await page.mouse.move(x, y);
        await frames.run();
        await page.mouse.down();
        await frames.run();
        await page.mouse.up();
        await frames.run();
    };
    await press("b");
    for (const [x, y] of [[620, 440], [520, 440], [720, 440], [620, 500], [520, 380], [720, 380]] as const) {
        await click(x, y);
        if ((await texts(page, ".structure-card")).length) break;
    }
    await pick(page, ".shop-item", "Combine harvester");
    await pick(page, ".shop-item", "Utility tractor");
    await frames.run();
    await press("f");
    for (const [x, y] of [[560, 220], [760, 220], [760, 320], [560, 320]] as const) await click(x, y);
    await press("Enter");
    // Sown from the card: every crop is listed with its months, and the sandbox has it ripe at once.
    const crops = await texts(page, ".crop-row");
    expect(crops).toHaveLength(5);
    expect(crops[0]).toMatch(/^Winter wheat (Suits|Fair on|Poor on) this soil Sow Sep–Oct · harvest Aug–Sep [\d,]+ L\/ha$/);
    await pick(page, ".crop-row", "Oats");
    await until(frames, () => texts(page, ".sow")).toEqual(["Sow oats"]);
    await pick(page, ".sow", "Sow oats");
    await until(frames, () => texts(page, ".harvest")).toEqual(["Harvest with combine"]);
    await pick(page, ".harvest", "Harvest with combine");

    expect(await texts(page, ".path-panel")).toEqual([]);
    await press("v");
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
    // Off again with the same key.
    if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/path-labels.png` });
    await press("v");
    expect(await texts(page, ".path-label")).toEqual([]);
    expect(await texts(page, ".path-panel")).toEqual([]);
});
