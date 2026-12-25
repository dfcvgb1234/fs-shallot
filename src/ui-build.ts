import type { World } from "@dylanebert/shallot";
import { brushRange, Build, isRoadTool, isTerrainTool, setBrush, setTool, type Tool } from "./build";
import { Fields } from "./fields";
import {
    choosingBend,
    draftLength,
    ROAD_SHAPE_LIST,
    ROAD_TYPE_LIST,
    ROAD_TYPES,
    type RoadShape,
    Roads,
    setRoadShape,
} from "./roads";
import { Structures } from "./structures";
import { resetTerrainEdits, Terrain } from "./terrain";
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
    { tool: "flatten", label: "Flatten", key: "T" },
    { tool: "raise", label: "Raise / lower" },
    { tool: "smooth", label: "Smooth" },
];

const SHAPES: Record<RoadShape, { label: string; title: string }> = {
    straight: { label: "Straight", title: "Straight stretches between points" },
    curved: { label: "Curved", title: "Click where the road bends, then where it ends" },
    smooth: { label: "Smooth", title: "Each stretch flows on from the one before" },
};

/** What the next click does while drawing a road. */
function roadStep(world: World): string {
    const { shape, draft, bend } = world.resource(Roads);
    if (draft.length === 0) return "click to start the road (it joins nearby roads)";
    if (choosingBend(world)) return "click where the road should bend";
    if (bend) return "click where the curve ends";
    if (shape === "smooth" && draft[draft.length - 1]!.direction) return "click where the road curves to";
    if (shape === "smooth") return "click to set the first stretch; the next ones curve on from it";
    return "click to add points";
}

const TERRAIN_HINTS = {
    flatten: "Hold left mouse to level the ground to the height where you pressed",
    raise: "Hold left mouse to raise the ground · hold Shift as well to lower it",
    smooth: "Hold left mouse to smooth bumps and steps",
};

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
    const shapes = ROAD_SHAPE_LIST.map((shape) => {
        const { label, title } = SHAPES[shape];
        const button = element("button", { className: "button build-tool", title: `${title} (C for the next shape)` }, label);
        button.addEventListener("click", () => setRoadShape(world, shape));
        return { shape, button };
    });
    const shapeRow = element(
        "div",
        { className: "build-tools road-shapes" },
        element("span", { className: "build-title" }, "Shape"),
        ...shapes.map((s) => s.button),
        element("kbd", {}, "C"),
    );
    const hint = element("div", { className: "build-hint" });

    // Brush size and strength, and resetting the edits, for the terrain tools.
    const range = (min: number, max: number, step: number, value: number) =>
        element("input", { type: "range", min: String(min), max: String(max), step: String(step), value: String(value) });
    const size = range(...brushRange(world), 1, build.brush.radius);
    size.className = "brush-size";
    size.addEventListener("input", () => setBrush(world, { radius: Number(size.value) }));
    const strength = range(5, 100, 5, build.brush.strength * 100);
    strength.className = "brush-strength";
    strength.addEventListener("input", () => setBrush(world, { strength: Number(strength.value) / 100 }));
    const sizeLabel = element("span", { className: "brush-value" });
    const strengthLabel = element("span", { className: "brush-value" });
    const reset = element("button", { className: "button reset-edits", title: "Undo every terrain edit" }, "Reset edits");
    reset.addEventListener("click", () => resetTerrainEdits(world));
    const brushControls = element(
        "div",
        { className: "brush-controls" },
        element("label", {}, "Size", size, sizeLabel),
        element("label", {}, "Strength", strength, strengthLabel),
        reset,
    );
    const message = element("span", { className: "build-message" });
    const node = element(
        "div",
        { className: "build-bar" },
        element("div", { className: "build-tools" }, element("span", { className: "build-title" }, "Build"), ...buttons.map((b) => b.button)),
        shapeRow,
        brushControls,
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
            const terrain = world.resource(Terrain);
            const key = `${build.version}:${fields.version}:${roads.version}:${structures.version}:${length}:${terrain.edited}:${terrain.version}`;
            if (key === shown) return;
            shown = key;
            for (const { tool: t, button } of buttons) button.classList.toggle("active", t === tool);
            for (const { shape, button } of shapes) button.classList.toggle("active", shape === roads.shape);
            shapeRow.hidden = !isRoadTool(tool);
            let text = "";
            let problem = "";
            if (tool === "field") {
                text = "Click to place corners · click the first corner, double-click or Enter to close · Backspace undo · Esc cancel";
                problem = fields.message;
            } else if (tool === "barn") {
                text = "Click to place · R / Shift+R rotate · Esc cancel";
                problem = structures.problem;
            } else if (isTerrainTool(tool)) {
                text = `${TERRAIN_HINTS[tool]} · [ ] brush size · Esc stop`;
            } else if (isRoadTool(tool)) {
                const spec = ROAD_TYPES[tool];
                text =
                    `${spec.label}, ${spec.width} m wide · ${roadStep(world)} · ` +
                    `double-click or Enter builds it · Backspace undo · Esc stop` +
                    (length > 0 ? ` · ${length} m` : "");
                problem = roads.message;
            }
            message.textContent = problem;
            hint.replaceChildren(text, ...(problem ? [element("br"), message] : []));
            hint.hidden = !tool;
            brushControls.hidden = !isTerrainTool(tool);
            [size.min, size.max] = brushRange(world).map(String) as [string, string];
            size.value = String(Math.round(build.brush.radius));
            sizeLabel.textContent = `${Math.round(build.brush.radius)} m`;
            strength.value = String(Math.round(build.brush.strength * 100));
            strengthLabel.textContent = `${Math.round(build.brush.strength * 100)}%`;
            reset.disabled = !terrain.edited;
        },
    };
}
