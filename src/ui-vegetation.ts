import type { World } from "@dylanebert/shallot";
import { element } from "./ui-fields";
import { setVegetation, Vegetation, type VegetationSettings } from "./vegetation";

const SLIDERS: { key: keyof VegetationSettings; label: string; hint: string }[] = [
    { key: "trees", label: "Trees", hint: "Share of the map under forest" },
    { key: "bushes", label: "Bushes", hint: "How many bushes grow along forest edges, near water and in the open" },
    { key: "grass", label: "Grass", hint: "How thick the grass is; 0 turns it off, which is quickest to draw" },
];

/** The Vegetation section of the terrain panel: how much grows, and how many plants stand. */
export function vegetationSection(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Vegetation);
    const rows = SLIDERS.map(({ key, label, hint }) => {
        const input = element("input", { type: "range", min: "0", max: "1", step: "0.01", value: String(state.settings[key]) });
        const value = element("span", { className: "value" }, state.settings[key].toFixed(2));
        input.addEventListener("input", () => {
            setVegetation(world, { [key]: Number(input.value) });
            value.textContent = state.settings[key].toFixed(2);
        });
        return element(
            "label",
            { className: "slider", title: hint },
            element("span", { className: "slider-head" }, element("span", {}, label), value),
            input,
        );
    });
    const count = element("div", { className: "hint" });
    const node = element(
        "details",
        { className: "section vegetation", open: true },
        element("summary", { title: "Trees, bushes and grass" }, "Vegetation"),
        count,
        ...rows,
    );
    let shown = -1;
    return {
        node,
        update() {
            if (shown === state.version) return;
            shown = state.version;
            count.textContent = `${state.trees} trees · ${state.bushes} bushes`;
        },
    };
}
