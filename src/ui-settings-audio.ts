import type { World } from "@dylanebert/shallot";
import { applyAudio, currentAudio } from "./sound/volumes";
import { element } from "./ui-fields";
import { type Page, pageNode, section, sliderRow, switchRow } from "./ui-settings-rows";

const VOLUMES = [
    { key: "all", label: "Everything" },
    { key: "music", label: "Music" },
    { key: "machines", label: "Machines" },
    { key: "weather", label: "Weather" },
] as const;

export function audioPage(world: World): Page {
    const sliders = VOLUMES.map(({ key, label }) => ({ key, ...sliderRow({ label, min: 0, max: 100, step: 1, unit: "%" }, (value) => applyAudio(world, { [key]: value / 100 })) }));
    const quiet = switchRow("Quiet while another window is in front", (quietBehind) => applyAudio(world, { quietBehind }));
    const node = pageNode(
        "Audio",
        section("Volume"),
        ...sliders.map((slider) => slider.node),
        element("div", { className: "hint" }, "Machines and weather are silent while the game stands still, as it does behind this menu."),
        section("In the background"),
        quiet.node,
        element("div", { className: "hint" }, "These choices are kept for your next visit."),
    );
    let shown = "";
    return {
        node,
        update() {
            const choices = currentAudio(world);
            const key = JSON.stringify(choices);
            if (key === shown) return;
            shown = key;
            for (const slider of sliders) slider.show(Math.round(choices[slider.key] * 100));
            quiet.input.checked = choices.quietBehind;
        },
    };
}
