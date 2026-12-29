import type { World } from "@dylanebert/shallot";
import { DepthOfField } from "./depth-of-field";
import { FrameStats } from "./frame-stats";
import { LEAST_RESOLUTION, Picture, SHADOWS, type Shadows } from "./picture";
import { applyGraphics } from "./settings";
import { element } from "./ui-fields";
import { type Page, pageNode, section, sliderRow, switchRow } from "./ui-settings-rows";

const SHADOW_LABELS: Record<Shadows, string> = { sharp: "Sharp", soft: "Softer, quicker to draw", off: "None" };

export function graphicsPage(world: World): Page {
    const effect = world.resource(DepthOfField);
    const stats = world.resource(FrameStats);
    const blur = switchRow("Depth of field", (depthOfField) => applyGraphics(world, { depthOfField }));
    const strength = sliderRow({ label: "Strength", min: 0, max: 1, step: 0.01 }, (value) => applyGraphics(world, { blur: value }));
    const grass = sliderRow({ label: "Thickness", min: 0, max: 1, step: 0.01 }, (value) => applyGraphics(world, { grass: value }));
    const picture = world.resource(Picture);
    const resolution = sliderRow({ label: "Resolution", min: LEAST_RESOLUTION * 100, max: 100, step: 5, unit: "%" }, (value) => applyGraphics(world, { resolution: value / 100 }));
    const shadows = element("select", { className: "control-input", ariaLabel: "Shadows" });
    for (const kind of SHADOWS) shadows.append(element("option", { value: kind }, SHADOW_LABELS[kind]));
    shadows.addEventListener("change", () => applyGraphics(world, { shadows: shadows.value as Shadows }));
    const fps = switchRow("Show frames per second", (on) => applyGraphics(world, { fps: on }));
    const node = pageNode(
        "Graphics",
        section("Focus"),
        blur.node,
        element("div", { className: "hint" }, "Blurs what is nearer and further than the point in the middle. It fades out as you zoom out."),
        strength.node,
        section("Grass"),
        grass.node,
        element("div", { className: "hint" }, "Less grass is quicker to draw; 0 turns it off."),
        section("Shadows"),
        shadows,
        section("Speed"),
        resolution.node,
        element("div", { className: "hint" }, "A lower resolution is quicker to draw, most of all on a large screen. The panels stay sharp."),
        fps.node,
        element("div", { className: "hint" }, "These choices are kept for your next visit."),
    );
    let shown = "";
    return {
        node,
        // The console changes some of these too.
        update() {
            const key = [effect.enabled, effect.strength, picture.grass, picture.resolution, picture.shadows, stats.shown].join();
            if (key === shown) return;
            shown = key;
            blur.input.checked = effect.enabled;
            strength.input.disabled = !effect.enabled;
            strength.show(effect.strength);
            grass.show(picture.grass);
            resolution.show(Math.round(picture.resolution * 100));
            shadows.value = picture.shadows;
            fps.input.checked = stats.shown;
        },
    };
}
