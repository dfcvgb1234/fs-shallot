import { holdFrames, pipelineWarnings, TIMEOUT } from "@dylanebert/shallot/testing";
import { expect, test } from "playwright/test";
import { click, clickSpots, open, pickMachine, texts, until } from "./tests/browser-helpers";

// Building a parking space, choosing what it is for, and buying from the shop, in the browser. What the machines
// do from there is checked in tests/parking.test.ts.
test.use(pipelineWarnings);

test("a space is built and set to tractors, and the shop shows a tractor and parks it there", async ({ page }) => {
    test.setTimeout(TIMEOUT.browser * 3);
    await page.setViewportSize({ width: 900, height: 540 });
    const frames = await holdFrames(page, ".build-bar");
    const { press } = await open(page, frames, "/?sandbox");
    const shot = async (name: string) => {
        if (process.env.SHALLOT_CAPTURE_DIR) await page.screenshot({ path: `${process.env.SHALLOT_CAPTURE_DIR}/${name}.png` });
    };

    // Without anywhere to keep it, nothing can be bought.
    await press("v");
    await until(frames, () => texts(page, ".shop-tile")).toHaveLength(24);
    expect((await texts(page, ".shop-tile")).slice(0, 2)).toEqual(["Combines 3 machines", "Tractors 3 machines"]);
    // Each has its picture: more than the empty backdrop.
    await until(frames, () =>
        page.evaluate(() =>
            [...document.querySelectorAll<HTMLCanvasElement>(".shop-picture")].filter((picture) => {
                const { data } = picture.getContext("2d")!.getImageData(0, 0, picture.width, picture.height);
                return new Set(new Uint32Array(data.buffer)).size > 60;
            }).length,
        ),
    ).toBe(24);
    await shot("shop-categories");
    await click(page, ".shop-tile", "Combines");
    await until(frames, () => texts(page, ".shop-item")).toHaveLength(3);
    await until(frames, () => texts(page, ".shop-problem")).toEqual(["Build a parking space or a vehicle barn first."]);
    // Esc goes back to the categories, and closes the shop from there.
    await press("Escape");
    await until(frames, () => texts(page, ".shop-tile")).toHaveLength(24);
    expect(await texts(page, ".shop-item, .shop-order")).toEqual([]);
    await press("Escape");
    await until(frames, () => texts(page, ".shop-window")).toEqual([]);

    // B steps from the barn to the small space. It stays in hand after one is built.
    await press("b");
    await until(frames, () => texts(page, ".build-tool.active")).toEqual(["Vehicle barn B"]);
    await press("b");
    await until(frames, () => texts(page, ".build-tool.active")).toEqual(["Small space"]);
    // Once one is built, the next is in hand on top of it.
    await clickSpots(page, frames, [[450, 300], [360, 240], [540, 240], [450, 200], [360, 340], [540, 340]], async () =>
        (await texts(page, ".build-message"))[0] === "Overlaps another building",
    );
    expect(await texts(page, ".build-tool.active")).toEqual(["Small space"]);
    await press("Escape");
    await until(frames, () => texts(page, ".build-tool.active")).toEqual([]);
    // Its card opens when it is clicked.
    await clickSpots(page, frames, [[450, 300], [360, 240], [540, 240], [450, 200], [360, 340], [540, 340]], async () => (await texts(page, ".structure-card")).length > 0);
    await until(frames, () => texts(page, ".bay-filter")).toEqual(["For: Anything"]);

    await click(page, ".bay-filter", "For");
    await until(frames, () => texts(page, ".filter-row")).toContain("Tractors");
    // What is too big for it can't be ticked.
    expect((await texts(page, ".filter-row.too-big")).sort()).toEqual(["Bale trailer", "Bale trailers", "Box semi-trailer", "Combine harvester", "Combines", "Disc harrow 12 m", "Disc mower 8.7 m", "Draper header", "Feed mixer wagon 16 t", "Fertilizer spreader 36 m", "Field sprayer 24 m", "Grain header", "Grain trailer 18 t", "Grain truck", "Headers", "Large baler", "Large combine", "Livestock trailer", "Livestock trailer, 18 cattle", "Long grain semi-trailer", "Manure spreader", "Manure spreader 18,000 L", "Medium baler", "Medium combine", "Milk semi-trailer", "Milk tanker", "Milk tanker 18,000 L", "Row-crop tractor with loader", "Seed drill 15 m", "Seed drill 8 m", "Seedbed cultivator 12 m", "Self-loading bale trailer", "Self-propelled sprayer 48 m", "Semi-trailers", "Short grain semi-trailer", "Straw blower 8 t", "Stubble cultivator 6 m", "Stubble cultivator 9 m", "Twelve-furrow plough", "Water tanker", "Water tanker 24,000 L"]);
    const tick = (label: string) =>
        page.evaluate((l) => [...document.querySelectorAll<HTMLElement>(".filter-row")].find((n) => n.textContent === l)!.querySelector("input")!.click(), label);
    await tick("Anything");
    await until(frames, () => texts(page, ".bay-filter")).toEqual(["For: Nothing"]);
    await tick("Tractors");
    await until(frames, () => texts(page, ".bay-filter")).toEqual(["For: Tractors"]);
    await shot("parking-card");

    // The shop opens for this space, at the tractors: nothing else may be kept there.
    await click(page, ".bay-buy", "Buy");
    await until(frames, () => texts(page, ".shop-view .card-title")).toEqual(["Utility tractor"]);
    expect(await texts(page, ".shop-problem")).toEqual([]);
    expect((await texts(page, ".shop-stats .stat-label")).slice(0, 2)).toEqual(["Power", "Towing capacity"]);
    // Its picture is drawn: the canvas holds more than its background.
    const colors = async () => {
        const png = (await page.locator(".shop-canvas").screenshot()).toString("base64");
        return page.evaluate(async (data) => {
            const image = new Image();
            image.src = `data:image/png;base64,${data}`;
            await image.decode();
            const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height });
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0);
            const { data: pixels } = context.getImageData(0, 0, image.width, image.height);
            const seen = new Set<number>();
            for (let i = 0; i < pixels.length; i += 4) seen.add((pixels[i]! >> 3) * 1024 + (pixels[i + 1]! >> 3) * 32 + (pixels[i + 2]! >> 3));
            return seen.size;
        }, png);
    };
    await until(frames, colors).toBeGreaterThan(60);
    await shot("shop");

    // The medium tractor alone comes with a front loader, if that is ticked: another machine to the rules, the same one in the list.
    const option = page.locator(".shop-option");
    expect(await option.isVisible()).toBe(false);
    await click(page, ".shop-item", "Row-crop tractor");
    await until(frames, () => option.isVisible()).toBe(true);
    await option.evaluate((box: HTMLInputElement) => box.click());
    await until(frames, () => texts(page, ".shop-view .card-title")).toEqual(["Row-crop tractor with loader"]);
    expect(await texts(page, ".shop-item.active")).toEqual(["Row-crop tractor"]);
    expect(await texts(page, ".shop-stats .stat-label")).toContain("Front loader");
    await shot("shop-loader");

    await click(page, ".shop-back", "‹");
    await until(frames, () => texts(page, ".shop-tile:not(.unsuited)")).toEqual(["Tractors 3 machines"]);
    await pickMachine(page, frames, "Seeders", "Seed drill 4 m");
    await until(frames, () => texts(page, ".shop-problem")).toEqual(["That space is set to other machines."]);
    await pickMachine(page, frames, "Tractors", "Utility tractor");
    await until(frames, () => texts(page, ".shop-problem")).toEqual([]);
    await click(page, ".shop-buy", "Get it");
    await until(frames, () => texts(page, ".shop-bought")).toHaveLength(1);
    // The only space is taken now.
    await until(frames, () => texts(page, ".shop-problem")).toEqual(["Every space for it is taken."]);
    await press("v");
    await until(frames, () => texts(page, ".shop-window")).toEqual([]);
    await until(frames, async () => (await texts(page, ".bay-row"))[0]).toBe("1 Utility tractor Parked");
    await shot("parked");
});
