import type { World } from "@dylanebert/shallot";
import { canFillScreen, fillScreen, fillsScreen } from "./fullscreen";
import { CROP_DISTANCES, INTERFACE_SIZES, LEAST_RESOLUTION, SHADOWS, type Shadows } from "./picture";
import { applyGraphics, currentGraphics, QUALITIES, type Quality, qualityOf } from "./settings";
import { element } from "./ui-fields";
import { type Page, pageNode, section, selectRow, sliderRow, switchRow } from "./ui-settings-rows";

const SHADOW_LABELS: Record<Shadows, string> = { sharp: "Sharp", soft: "Softer, quicker to draw", off: "None" };
const QUALITY_LABELS: Record<Quality, string> = { low: "Low, quickest to draw", medium: "Medium", high: "High" };

export function graphicsPage(world: World): Page {
    const quality = selectRow<Quality | "custom">(
        "Quality",
        [...(Object.keys(QUALITIES) as Quality[]).map((value) => ({ value, text: QUALITY_LABELS[value] })), { value: "custom", text: "Custom" }],
        (value) => {
            if (value !== "custom") applyGraphics(world, QUALITIES[value]);
        },
    );
    // Custom is what the choices below come to, not something to pick.
    const custom = quality.input.lastElementChild as HTMLOptionElement;
    const screen = switchRow("Full screen", (on) => void fillScreen(on));
    const size = selectRow(
        "Interface size",
        INTERFACE_SIZES.map((value) => ({ value: String(value), text: `${Math.round(value * 100)} %` })),
        (value) => applyGraphics(world, { interfaceSize: Number(value) }),
    );
    const resolution = sliderRow({ label: "Resolution", min: LEAST_RESOLUTION * 100, max: 100, step: 5, unit: "%" }, (value) => applyGraphics(world, { resolution: value / 100 }));
    const shadows = selectRow(
        "Shadows",
        SHADOWS.map((value) => ({ value, text: SHADOW_LABELS[value] })),
        (value) => applyGraphics(world, { shadows: value }),
    );
    const crops = sliderRow({ label: "Crops drawn to", min: CROP_DISTANCES.least, max: CROP_DISTANCES.most, step: 20, unit: "m" }, (cropDistance) => applyGraphics(world, { cropDistance }));
    const grass = sliderRow({ label: "Grass thickness", min: 0, max: 100, step: 1, unit: "%" }, (value) => applyGraphics(world, { grass: value / 100 }));
    const blur = switchRow("Depth of field", (depthOfField) => applyGraphics(world, { depthOfField }));
    const strength = sliderRow({ label: "Strength", min: 0, max: 100, step: 1, unit: "%" }, (value) => applyGraphics(world, { blur: value / 100 }));
    const fps = switchRow("Show frames per second", (on) => applyGraphics(world, { fps: on }));
    const node = pageNode(
        "Graphics",
        section("Screen"),
        screen.node,
        size.node,
        fps.node,
        section("Quality"),
        quality.node,
        element("div", { className: "hint" }, "Sets the choices below together. Lower is quicker to draw."),
        resolution.node,
        element("div", { className: "hint" }, "Matters most on a large screen. The panels stay sharp."),
        shadows.node,
        crops.node,
        element("div", { className: "hint" }, "Further off, fields are only colored like their crop."),
        grass.node,
        section("Focus"),
        blur.node,
        element("div", { className: "hint" }, "Blurs what is nearer and further than the point in the middle. It fades out as you zoom out."),
        strength.node,
        element("div", { className: "hint" }, "These choices are kept for your next visit, but for full screen."),
    );
    let shown = "";
    return {
        node,
        // The console changes some of these too, and the browser leaves full screen by itself.
        update() {
            const now = currentGraphics(world);
            const full = fillsScreen();
            const key = JSON.stringify([now, full]);
            if (key === shown) return;
            shown = key;
            screen.node.hidden = !canFillScreen();
            screen.input.checked = full;
            size.input.value = String(now.interfaceSize);
            const made = qualityOf(now);
            custom.hidden = made !== null;
            quality.input.value = made ?? "custom";
            resolution.show(Math.round(now.resolution * 100));
            shadows.input.value = now.shadows;
            crops.show(now.cropDistance);
            grass.show(Math.round(now.grass * 100));
            blur.input.checked = now.depthOfField;
            strength.input.disabled = !now.depthOfField;
            strength.show(Math.round(now.blur * 100));
            fps.input.checked = now.fps;
        },
    };
}
