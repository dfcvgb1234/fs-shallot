import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, open, texts, until } from "./tests/browser-helpers";

// Bidding for a neighbour's land in the browser. How an auction goes is checked in src/countryside/auction.test.ts.
test.use(pipelineWarnings);

test("the player attends an auction, bids for the land and gets it", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 5);
    await page.setViewportSize({ width: 960, height: 600 });
    const frames = await holdFrames(page, ".dock");
    await open(page, frames);
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    const command = async (text: string) => {
        await page.keyboard.press("Backquote");
        await page.locator(".console-input").fill(text);
        await page.keyboard.press("Enter");
        await page.keyboard.press("Backquote");
        await frames.run();
    };
    await click(page, ".land-toggle", "Land");
    await command("money 2000000");
    await command("auction");
    await until(frames, async () => (await texts(page, ".auction-text"))[0] ?? "").toMatch(/^\w+ is selling plot \d+, .* worth €[\d,]+\. The auction is in \d days?/);
    const number = /plot (\d+)/.exec((await texts(page, ".auction-text"))[0]!)![1]!;
    await click(page, ".auction-show", "Show it");
    await until(frames, () => texts(page, ".plot-card .card-title")).toEqual([`Plot ${number}`]);
    await click(page, ".auction-attend", "Attend");
    await until(frames, () => texts(page, ".auction-attend")).toEqual(["You will be there"]);
    await shot("auction-news");
    await command("skip 0.1");
    await until(frames, () => texts(page, ".auction-window .card-title")).toEqual([`Auction of plot ${number}`]);
    const date = await texts(page, ".top-date");
    const money = async () => Number((await texts(page, ".top-money"))[0]!.replace(/\D/g, ""));
    const before = await money();

    // Bid whenever somebody else leads, until it is over.
    const step = () =>
        page.evaluate(() => {
            const bid = document.querySelector<HTMLButtonElement>(".auction-bid")!;
            if (!bid.hidden && !bid.disabled) bid.click();
            return !document.querySelector<HTMLElement>(".auction-pay")!.hidden;
        });
    let looked = false;
    const bidding = async () => {
        await frames.run();
        const over = await step();
        if (!looked && (await texts(page, ".auction-line")).length > 2) {
            looked = true;
            await shot("auction");
        }
        return over;
    };
    // Bidding takes its time: twenty bids and the calls after the last are about a minute.
    await expect.poll(bidding, { timeout: TIMEOUT.browser * 3, intervals: [0] }).toBe(true);
    expect((await texts(page, ".auction-status"))[0]).toContain(`Plot ${number} is yours for €`);
    // They pay before they go, in cash or on a loan.
    expect(await texts(page, ".auction-window > .button")).toEqual([expect.stringMatching(/^Pay €/), "Buy with a loan…"]);
    await shot("auction-won");
    await click(page, ".auction-pay", "Pay");
    await until(frames, () => texts(page, ".auction-leave")).toEqual(["Leave"]);
    expect(await texts(page, ".top-date")).toEqual(date);
    const price = Number((await texts(page, ".auction-price"))[0]!.replace(/\D/g, ""));
    expect(before - (await money())).toBe(price);
    await click(page, ".auction-leave", "Leave");
    await until(frames, () => texts(page, ".auction-window .card-title")).toEqual([]);
    expect((await texts(page, ".plot-card"))[0]).toContain("You");
});
