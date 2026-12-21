import type { World } from "@dylanebert/shallot";
import { Build, isRoadTool, setTool, type Tool } from "./build";
import { Fields } from "./fields";
import { draftLength, ROAD_TYPE_LIST, ROAD_TYPES, Roads } from "./roads";
import { Structures } from "./structures";
import { element } from "./ui-fields";

const TOOLS: { tool: Tool; label: string; key?: string; swatch?: string }[] = [
    { tool: "field", label: "Field", key: "F" },
    { tool: "barn", label: "Vehicle barn", key: "B" },
    ...ROAD_TYPE_LIST.map((type) => ({
        tool: type,
        label: ROAD_TYPES[type].label,
        key: type === ROAD_TYPE_LIST[0] ? "G" : undefined,
        swatch: ROAD_TYPES[type].surface === "asphalt" ? "#2b2c2e" : "#8a6a44",
    })),
];

/** The build menu along the bottom: one button per tool, and a hint line for the active one. */
export function buildBar(world: World): { node: HTMLElement; update(): void } {
    const build = world.resource(Build);
    const buttons = TOOLS.map(({ tool, label, key, swatch }) => {
        const button = element(
            "button",
            { className: "button build-tool", title: key ? `${label} (${key})` : label },
            ...(swatch ? [element("span", { className: "road-swatch" })] : []),
            label,
            ...(key ? [element("kbd", {}, key)] : []),
        );
        const chip = button.querySelector<HTMLElement>(".road-swatch");
        if (chip && swatch) chip.style.background = swatch;
        button.addEventListener("click", () => setTool(world, tool));
        return { tool, button };
    });
    const hint = element("div", { className: "build-hint" });
    const message = element("span", { className: "build-message" });
    const node = element(
        "div",
        { className: "build-bar" },
        element("div", { className: "build-tools" }, element("span", { className: "build-title" }, "Build"), ...buttons.map((b) => b.button)),
        hint,
    );
    let shown = "";
    return {
        node,
        update() {
            const tool = build.tool;
            const fields = world.resource(Fields);
            const roads = world.resource(Roads);
            const structures = world.resource(Structures);
            const length = isRoadTool(tool) ? Math.round(draftLength(world)) : 0;
            const key = `${build.version}:${fields.version}:${roads.version}:${structures.version}:${length}`;
            if (key === shown) return;
            shown = key;
            for (const { tool: t, button } of buttons) button.classList.toggle("active", t === tool);
            let text = "";
            let problem = "";
            if (tool === "field") {
                text = "Click to place corners · click the first corner, double-click or Enter to close · Backspace undo · Esc cancel";
                problem = fields.message;
            } else if (tool === "barn") {
                text = "Click to place · R / Shift+R rotate · Esc cancel";
                problem = structures.problem;
            } else if (isRoadTool(tool)) {
                const spec = ROAD_TYPES[tool];
                text =
                    `${spec.label}, ${spec.width} m wide · click to add points (they join nearby roads) · ` +
                    `double-click or Enter builds it · Backspace undo · Esc stop` +
                    (length > 0 ? ` · ${length} m` : "");
                problem = roads.message;
            }
            message.textContent = problem;
            hint.replaceChildren(text, ...(problem ? [element("br"), message] : []));
            hint.hidden = !tool;
        },
    };
}
