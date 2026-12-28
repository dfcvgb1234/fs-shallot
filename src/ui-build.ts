import type { World } from "@dylanebert/shallot";
import { Areas, draftSurface, SURFACE_LABELS } from "./areas";
import { BARRIER_TYPE_LIST, BARRIER_TYPES, barrierDraftLength, Barriers } from "./barriers";
import {
    brushRadius,
    brushRange,
    Build,
    isAreaTool,
    isBarrierTool,
    isPlantTool,
    isRoadTool,
    isStructureTool,
    isTerrainTool,
    setBrush,
    setTool,
    type Tool,
} from "./build";
import { buildsMarkets } from "./countryside";
import { landProblem, mayChange } from "./countryside/land";
import { Dock } from "./dock";
import { draftArea, Fields } from "./fields";
import { ploughProblem } from "./fields/tillage";
import {
    choosingBend,
    draftLength,
    draftPieces,
    ROAD_SHAPE_LIST,
    ROAD_TYPE_LIST,
    ROAD_TYPES,
    type RoadShape,
    Roads,
    setRoadShape,
} from "./roads";
import { durationText } from "./economy/clock";
import { formatMoney } from "./economy/money";
import { areaPrice, barrierPrice, bridgePrice, CLEAR_COST, earthworksPrice, GATE_PRICE, plantCost, type Price, roadPrice, STRUCTURE_PRICES } from "./economy/prices";
import { Intake, lineLength, plannedVolume, Planning, removeItems } from "./planning";
import { PARKING_KINDS, STRUCTURE_LIST, type StructureKind, Structures } from "./structures";
import { ANIMAL_KINDS } from "./animals/buildings";
import { PRODUCTION_KINDS } from "./production/buildings";
import { SURFACES, Terrain } from "./terrain";
import { element, formatArea } from "./ui-fields";
import { icon, type IconName, TOOL_ICONS } from "./ui-icons";
import { Planted, restorePlants, SPECIES, SPECIES_LIST, Vegetation } from "./vegetation";

interface ToolButton {
    tool: Exclude<Tool, null>;
    label: string;
    key?: string;
    swatch?: string;
}

const SURFACE_SWATCHES = { asphalt: "#3d3e41", gravel: "#9a958c", dirt: "#8a6a44", grass: "#5f8a34" };

const forAnimals = (kind: StructureKind) => ANIMAL_KINDS.includes(kind);
const isProduction = (kind: StructureKind) => (PRODUCTION_KINDS as readonly StructureKind[]).includes(kind);

/** The menu's tabs and their tools. A key on the first of a kind steps through that kind. */
const TABS: { title: string; icon: IconName; tools: ToolButton[] }[] = [
    {
        title: "Ground",
        icon: "ground",
        tools: [
            { tool: "field", label: "Field", key: "F" },
            ...SURFACES.map((surface, i) => ({
                tool: surface,
                label: SURFACE_LABELS[surface],
                key: i === 0 ? "P" : undefined,
                swatch: SURFACE_SWATCHES[surface],
            })),
        ],
    },
    {
        title: "Roads",
        icon: "road",
        tools: ROAD_TYPE_LIST.map((type, i) => ({
            tool: type,
            label: ROAD_TYPES[type].label,
            key: i === 0 ? "G" : undefined,
            swatch: ROAD_TYPES[type].surface === "asphalt" ? "#2b2c2e" : "#8a6a44",
        })),
    },
    {
        title: "Parking",
        icon: "parking",
        tools: STRUCTURE_LIST.filter(({ kind }) => PARKING_KINDS.includes(kind)).map(({ kind, label }) => ({ tool: kind, label, key: kind === "vehicle-barn" ? "B" : undefined })),
    },
    {
        title: "Buildings",
        icon: "buildings",
        tools: STRUCTURE_LIST.filter(({ kind }) => kind !== "market" && !PARKING_KINDS.includes(kind) && !isProduction(kind) && !forAnimals(kind)).map(({ kind, label }) => ({ tool: kind, label })),
    },
    { title: "Productions", icon: "mill", tools: STRUCTURE_LIST.filter(({ kind }) => isProduction(kind)).map(({ kind, label }) => ({ tool: kind, label })) },
    { title: "Animals", icon: "cow", tools: STRUCTURE_LIST.filter(({ kind }) => forAnimals(kind)).map(({ kind, label }) => ({ tool: kind, label })) },
    { title: "Markets", icon: "market", tools: [{ tool: "market", label: "Market" }] },
    {
        title: "Fences",
        icon: "fence",
        tools: [
            ...BARRIER_TYPE_LIST.map((type, i) => ({ tool: type, label: BARRIER_TYPES[type].label, key: i === 0 ? "H" : undefined })),
            { tool: "gate", label: "Gate" },
        ],
    },
    {
        title: "Plants",
        icon: "plants",
        tools: [
            ...SPECIES_LIST.map((species, i) => ({ tool: species, label: SPECIES[species].label, key: i === 0 ? "N" : undefined })),
            { tool: "clear-plants", label: "Clear plants", key: "X" },
        ],
    },
    {
        title: "Terrain",
        icon: "terrain",
        tools: [
            { tool: "flatten", label: "Flatten", key: "T" },
            { tool: "raise", label: "Raise / lower" },
            { tool: "smooth", label: "Smooth" },
        ],
    },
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

/** What the road being drawn costs with its bridges, how long the slowest part of it takes, and how much of it is bridge. */
function roadDraft(world: World): Price & { bridges: number } {
    const type = world.resource(Roads).drafting;
    const sum = { cost: 0, months: 0, bridges: 0 };
    if (!type) return sum;
    for (const { points, bridge } of draftPieces(world)) {
        const length = lineLength(points);
        const { cost, months } = (bridge ? bridgePrice : roadPrice)(type, length);
        sum.cost += cost;
        sum.months = Math.max(sum.months, months);
        if (bridge) sum.bridges += length;
    }
    return sum;
}

/** What is being drawn costs, for the hint line: per piece for what is placed one by one. */
function draftPrice(tool: Tool, { length, road, area, volume }: { length: number; road: Price; area: number; volume: number }): string {
    const say = ({ cost, months }: Price) => (cost > 0 ? `${formatMoney(cost)}, ${durationText(months)}` : "Free");
    if (isStructureTool(tool)) return say(STRUCTURE_PRICES[tool]);
    if (tool === "gate") return say(GATE_PRICE);
    if (isPlantTool(tool)) return `${formatMoney(plantCost(tool))} each`;
    if (tool === "clear-plants") return `${formatMoney(CLEAR_COST)} per plant`;
    if (isRoadTool(tool) && road.cost > 0) return say(road);
    if (isBarrierTool(tool) && length > 0) return say(barrierPrice(tool, length));
    if (isAreaTool(tool) && area > 0) return say(areaPrice(tool, area));
    if (tool === "field" && area > 0) return "Free, ploughed by your tractor";
    if (isTerrainTool(tool) && volume > 0) return `Earthworks so far: ${volume.toLocaleString("en")} m³, ${say(earthworksPrice(volume))}`;
    return "";
}

/** The build menu along the bottom: a tab per kind of tool, the open tab's tools, and a hint line for the active one. */
export function buildBar(world: World): { node: HTMLElement; update(): void } {
    const build = world.resource(Build);
    const makeButton = ({ tool, label, key, swatch }: ToolButton) => {
        const button = element(
            "button",
            { className: "button build-tool", title: key ? `${label} (${key})` : label },
            ...(swatch ? [element("span", { className: "road-swatch" })] : TOOL_ICONS[tool] ? [icon(TOOL_ICONS[tool])] : []),
            label,
            ...(key ? [element("kbd", {}, key)] : []),
        );
        const chip = button.querySelector<HTMLElement>(".road-swatch");
        if (chip && swatch) chip.style.background = swatch;
        button.addEventListener("click", () => setTool(world, tool));
        return { tool, button };
    };
    let open = 0;
    let lastTool: Tool = null;
    const tabs = TABS.map(({ title, icon: drawing, tools }, i) => {
        const buttons = tools.map(makeButton);
        const tab = element("button", { className: "button build-tab" }, icon(drawing), title);
        tab.addEventListener("click", () => {
            // Looking elsewhere puts the tool in hand away; the open tab closes.
            setTool(world, null);
            open = open === i ? -1 : i;
            shown = "";
        });
        const row = element("div", { className: "build-tools" }, ...buttons.map((b) => b.button));
        return { tab, row, buttons };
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
    const size = range(...brushRange(world), 1, brushRadius(world));
    size.className = "brush-size";
    size.addEventListener("input", () => setBrush(world, { radius: Number(size.value) }));
    const strength = range(5, 100, 5, build.brush.strength * 100);
    strength.className = "brush-strength";
    strength.addEventListener("input", () => setBrush(world, { strength: Number(strength.value) / 100 }));
    const sizeLabel = element("span", { className: "brush-value" });
    const strengthLabel = element("span", { className: "brush-value" });
    const planning = world.resource(Planning);
    const strokes = () => planning.items.filter(({ spec }) => spec.kind === "stroke");
    const reset = element("button", { className: "button reset-edits", title: "Take every terrain stroke out of the plan" }, "Reset planned earthworks");
    reset.addEventListener("click", () => removeItems(world, strokes()));
    const restore = element("button", { className: "button restore-plants", title: "Let what you cleared grow back" }, "Restore natural plants");
    restore.addEventListener("click", () => {
        restorePlants(world);
        shown = "";
    });
    const strengthControl = element("label", {}, "Strength", strength, strengthLabel);
    const brushControls = element(
        "div",
        { className: "brush-controls" },
        element("label", {}, "Size", size, sizeLabel),
        strengthControl,
        reset,
        restore,
    );
    const message = element("span", { className: "build-message" });
    const node = element(
        "div",
        { className: "build-bar" },
        hint,
        brushControls,
        shapeRow,
        ...tabs.map((t) => t.row),
        element("div", { className: "build-tabs" }, ...tabs.map((t) => t.tab)),
    );
    let shown = "";
    const intake = world.resource(Intake);
    const dock = world.resource(Dock);
    /** m³ the plan moves, as last added up */
    let measured = { shape: -1, at: 0, volume: 0 };
    return {
        node,
        update() {
            node.hidden = dock.panel !== "build";
            if (node.hidden) return;
            const tool = build.tool;
            const fields = world.resource(Fields);
            const roads = world.resource(Roads);
            const structures = world.resource(Structures);
            const areas = world.resource(Areas);
            const barriers = world.resource(Barriers);
            const planted = world.resource(Planted);
            const cleared = world.resource(Vegetation).cleared.size;
            const length = isRoadTool(tool)
                ? Math.round(draftLength(world))
                : isBarrierTool(tool)
                  ? Math.round(barrierDraftLength(world))
                  : 0;
            const road = roadDraft(world);
            const area = isAreaTool(tool) ? formatArea(draftSurface(world)) : "";
            const field = tool === "field" ? Math.round(draftArea(world)) : 0;
            const terrain = world.resource(Terrain);
            // Adding up a million samples is not for every frame.
            const now = performance.now();
            if (isTerrainTool(tool) && terrain.shape !== measured.shape && now - measured.at > 150)
                measured = { shape: terrain.shape, at: now, volume: Math.round(plannedVolume(world)) };
            const volume = isTerrainTool(tool) ? measured.volume : 0;
            const { brushAt } = build;
            const outside = brushAt && !mayChange(world, ...brushAt) ? landProblem(world, [brushAt]) : "";
            const missing = tool === "field" && !intake.sandbox ? (ploughProblem(world) ?? "") : "";
            const key = `${outside}:${missing}:${build.version}:${fields.version}:${roads.version}:${structures.version}:${length}:${road.cost}:${terrain.edited}:${terrain.version}:${areas.version}:${barriers.version}:${planted.version}:${cleared}:${area}:${planning.version}:${field}:${volume}:${buildsMarkets(world)}`;
            if (key === shown) return;
            shown = key;
            // A tool picked up any other way (a key, the Fields panel) opens its tab.
            if (tool !== lastTool && tool) open = tabs.findIndex((t) => t.buttons.some((b) => b.tool === tool));
            lastTool = tool;
            for (const [i, { tab, row, buttons }] of tabs.entries()) {
                tab.hidden = TABS[i]!.title === "Markets" && !buildsMarkets(world);
                tab.classList.toggle("active", i === open);
                row.hidden = i !== open;
                for (const { tool: t, button } of buttons) button.classList.toggle("active", t === tool);
            }
            for (const { shape, button } of shapes) button.classList.toggle("active", shape === roads.shape);
            shapeRow.hidden = !isRoadTool(tool);
            let text = "";
            let problem = "";
            if (tool === "field") {
                text =
                    "Click to place corners · click the first corner, double-click or Enter to close · Backspace undo · Esc cancel" +
                    (field > 0 ? ` · ${formatArea(field)}` : "");
                problem = fields.message || missing;
            } else if (isAreaTool(tool)) {
                text =
                    `${SURFACE_LABELS[tool]} · click to place corners · click the first corner, double-click or Enter to close · ` +
                    `Backspace undo · Esc cancel${areas.draft.length > 1 ? ` · ${area}` : ""}`;
                problem = areas.message;
            } else if (isBarrierTool(tool)) {
                text =
                    `${BARRIER_TYPES[tool].label} · click to add points · double-click or Enter ends it · ` +
                    `Backspace undo · Esc stop${length > 0 ? ` · ${length} m` : ""}`;
                problem = barriers.message;
            } else if (tool === "gate") {
                text = "Click a hedge or fence to put a gate in it · Esc stop";
                problem = barriers.message;
            } else if (isPlantTool(tool)) {
                text = `${SPECIES[tool].label} · click to plant · Backspace takes back the last one · Esc stop`;
                problem = planted.problem;
            } else if (tool === "clear-plants") {
                text = "Hold left mouse to clear trees and bushes · [ ] brush size · Esc stop";
                problem = outside;
            } else if (isStructureTool(tool)) {
                text =
                    tool !== "vehicle-barn" && PARKING_KINDS.includes(tool)
                        ? "Click to place, one after another; next to a space it joins the row · Ctrl+wheel or R / Shift+R rotate · Esc stop"
                        : "Click to place · Ctrl+wheel or R / Shift+R rotate · Esc cancel";
                problem = structures.problem;
            } else if (isTerrainTool(tool)) {
                text = `${TERRAIN_HINTS[tool]} · [ ] brush size · Esc stop`;
                problem = outside;
            } else if (isRoadTool(tool)) {
                const spec = ROAD_TYPES[tool];
                text =
                    `${spec.label}, ${spec.width} m wide · ${roadStep(world)} · ` +
                    `double-click or Enter ends it · Backspace undo · Esc stop` +
                    (length > 0 ? ` · ${length} m` : "") +
                    (road.bridges > 0 ? `, bridge ${Math.round(road.bridges)} m` : "");
                problem = roads.message;
            }
            const price = intake.sandbox ? "" : draftPrice(tool, { length, road, area: isAreaTool(tool) ? draftSurface(world) : field, volume });
            if (price) text = `${price} · ${text}`;
            message.textContent = problem;
            hint.replaceChildren(text, ...(problem ? [element("br"), message] : []));
            hint.hidden = !tool;
            const clearing = tool === "clear-plants";
            brushControls.hidden = !isTerrainTool(tool) && !clearing;
            strengthControl.hidden = reset.hidden = clearing;
            restore.hidden = !clearing;
            restore.disabled = cleared === 0;
            [size.min, size.max] = brushRange(world).map(String) as [string, string];
            size.value = String(Math.round(brushRadius(world)));
            sizeLabel.textContent = `${Math.round(brushRadius(world))} m`;
            strength.value = String(Math.round(build.brush.strength * 100));
            strengthLabel.textContent = `${Math.round(build.brush.strength * 100)}%`;
            reset.disabled = strokes().length === 0;
        },
    };
}
