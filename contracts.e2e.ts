import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { buyLand, click, open, texts, until } from "./tests/browser-helpers";

// The Contracts panel, its news and the card of a contracted field in the browser. The rules are checked in
// src/contracts/contracts.test.ts, and the work itself in tests/contracts.node.ts.
test.use(pipelineWarnings);

test("offers come with news, say what the player lacks, and lead to the field and its card", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 4);
    await page.setViewportSize({ width: 960, height: 600 });
    const frames = await holdFrames(page, ".dock");
    await open(page, frames);
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    // The first offers come as soon as there is a farm to offer them to.
    expect(await texts(page, ".contracts-count")).toEqual([]);
    await buyLand(page, frames);
    await until(frames, async () => (await texts(page, ".contract-text"))[0] ?? "").toMatch(/ offers you a contract\. .+ for €[\d,]+/);
    await until(frames, async () => Number((await texts(page, ".contracts-count"))[0] ?? 0)).toBeGreaterThan(0);
    // And all there are.
    await page.keyboard.press("Backquote");
    await page.locator(".console-input").fill("contracts");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Backquote");
    await frames.run();

    await click(page, ".contracts-news .button", "Contracts");
    await until(frames, () => texts(page, ".contracts-panel")).toHaveLength(1);
    await until(frames, async () => (await texts(page, ".contract-row.offered")).length).toBeGreaterThan(1);
    // They have been seen now.
    await until(frames, () => texts(page, ".contracts-count")).toEqual([]);
    // A new farm has no machines at all, so every offer names some.
    const offers = await texts(page, ".contract-row.offered");
    for (const offer of offers) expect(offer).toMatch(/€[\d,]+ .*You have \d.* for it · the offer ends .*Accept You lack an? /);
    expect(await page.evaluate(() => [...document.querySelectorAll<HTMLButtonElement>(".contracts-panel .accept-contract")].every((button) => button.disabled))).toBe(true);
    await shot("contracts-offers");

    await click(page, ".panel-tab", "Active");
    await until(frames, () => texts(page, ".contract-list")).toEqual([expect.stringContaining("no contracts to fulfil")]);
    await click(page, ".panel-tab", "Done");
    await until(frames, () => texts(page, ".contract-list")).toEqual([expect.stringContaining("finished no contracts yet")]);
    await click(page, ".panel-tab", "Offers");
    await until(frames, async () => (await texts(page, ".contract-row.offered")).length).toBe(offers.length);

    // A click on one looks at its field, whose card shows the same contract.
    const title = await page.evaluate(() => {
        const look = [...document.querySelectorAll<HTMLElement>(".contract-look")].find((n) => n.title === "Look at the field")!;
        look.click();
        return look.querySelector<HTMLElement>(".field-name")!.innerText;
    });
    await until(frames, async () => (await texts(page, ".field-card .card-section")).map((s) => s.toLowerCase())).toContain("contract");
    expect((await texts(page, ".field-card"))[0]).toContain(title);
    expect(await texts(page, ".field-card .accept-contract")).toEqual(["Accept"]);
    await shot("contracts-field");
});

test("the sandbox has no contracts", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 2);
    const frames = await holdFrames(page, ".dock");
    await open(page, frames, "/?sandbox");
    expect(await texts(page, ".dock-button")).not.toContain("Contracts");
});
