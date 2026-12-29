import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, type Page, test } from "playwright/test";
import { click, open, texts, until } from "./tests/browser-helpers";

// Making a rotation and giving it to many fields at once, in the browser. What the machines then do is checked in
// tests/rotation.test.ts.
test.use(pipelineWarnings);

/** Choose from a list by what it says. */
const choose = (page: Page, selector: string, text: string) =>
    page.evaluate(
        ([s, t]) => {
            const select = document.querySelector<HTMLSelectElement>(s!)!;
            select.value = [...select.options].find((o) => o.text === t)!.value;
            select.dispatchEvent(new Event("change", { bubbles: true }));
        },
        [selector, text],
    );

test("a rotation is made, given to several fields at once, and runs them", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 960, height: 600 });
    const frames = await holdFrames(page, ".build-bar");
    const { press } = await open(page, frames, "/?sandbox");
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };
    const draw = async (corners: readonly (readonly [number, number])[], name: string) => {
        await press("f");
        for (const [x, y] of corners) {
            await page.mouse.move(x, y);
            await frames.run();
            await page.mouse.down();
            await frames.run();
            await page.mouse.up();
            await frames.run();
        }
        await press("Enter");
        await until(frames, () => page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>(".field-title")].find((n) => n.offsetParent)?.value)).toBe(name);
    };
    await draw([[420, 150], [510, 150], [465, 210]], "Field 1");
    await draw([[530, 150], [620, 150], [575, 210]], "Field 2");

    await click(page, ".fields-toggle", "Fields");
    await until(frames, () => texts(page, ".field-line")).toHaveLength(2);
    await click(page, ".panel-tab", "Rotations");
    await until(frames, () => texts(page, ".rotation-row")).toEqual(["Wheat, maize, barley 3 harvests in 3 years 0 fields", "Barley, rye 2 harvests in 2 years 0 fields"]);
    await click(page, ".new-rotation", "New");
    await until(frames, async () => (await texts(page, ".add-step")).length).toBeGreaterThan(0);
    for (const [i, step] of ["Oats", "Oats", "Fallow", "Rye"].entries()) {
        await click(page, ".add-step", step);
        await until(frames, () => texts(page, ".step-row")).toHaveLength(i + 1);
    }
    expect((await texts(page, ".step-row")).map((row) => row.replace(/ ↑ ×$/, ""))).toEqual(["1. Oats", "2. Oats −15% repeat", "3. Fallow year", "4. Rye +25% rested"]);
    await page.evaluate(() => {
        const name = document.querySelector<HTMLInputElement>(".rotation-name")!;
        name.value = "Careful";
        name.dispatchEvent(new Event("change"));
    });
    await until(frames, () => texts(page, ".rotation-row.selected .field-name")).toEqual(["Careful"]);
    // It has its crops looked after until told not to.
    const care = () => page.evaluate(() => [...document.querySelectorAll<HTMLInputElement>(".rotation-care input")].map((box) => box.checked));
    expect(await texts(page, ".rotation-care")).toEqual(["Fertilize crops", "Spray weeds", "Water dry crops"]);
    expect(await care()).toEqual([true, true, false]);
    await page.evaluate(() => document.querySelector<HTMLElement>(".rotation-herbicide")!.click());
    await until(frames, care).toEqual([true, false, false]);
    // Whether the straw is baled is a choice for each, off to begin with.
    const bales = () => page.evaluate(() => document.querySelector<HTMLInputElement>(".rotation-bale")!.checked);
    expect(await bales()).toBe(false);
    await page.evaluate(() => document.querySelector<HTMLElement>(".rotation-bale")!.click());
    await frames.run();
    await until(frames, bales).toBe(true);
    await shot("rotations");

    // Every field at once, from the list.
    await click(page, ".panel-tab", "Fields");
    await until(frames, () => texts(page, ".field-line")).toHaveLength(2);
    expect(await texts(page, ".assign")).toEqual([]);
    await page.evaluate(() => document.querySelector<HTMLElement>(".tick-all")!.click());
    await until(frames, () => texts(page, ".tick-count")).toEqual(["2 ticked"]);
    await choose(page, ".assign-pick", "Careful");
    await shot("assign");
    await click(page, ".assign", "Assign");
    await until(frames, () => texts(page, ".field-rotation")).toEqual(["Careful", "Careful"]);
    expect(await texts(page, ".field-tags")).toEqual(["Oats in March", "Oats in March"]);

    // The card has the steps instead of the crops to sow by hand, and another can be made the next.
    await click(page, ".field-row", "Field 1");
    await until(frames, () => texts(page, ".rotation-step")).toHaveLength(4);
    expect(await texts(page, ".sow")).toEqual([]);
    expect(await texts(page, ".rotation-step.active .crop-name")).toEqual(["1. Oats · next"]);
    await click(page, ".rotation-step", "4. Rye");
    await until(frames, () => texts(page, ".rotation-plans")).toEqual(["Next sowing: rye in September."]);
    expect(await page.evaluate(() => { const card = document.querySelector(".field-card:not([hidden])")!; return card.scrollWidth - card.clientWidth; })).toBe(0);
    await shot("rotation-card");
    await choose(page, ".rotation-pick", "By hand");
    await until(frames, () => texts(page, ".sow")).toHaveLength(1);
    expect(await texts(page, ".rotation-step")).toEqual([]);
});
