import type { World } from "@dylanebert/shallot";
import { SURFACE_LABELS } from "./areas";
import { AreaDraft, draftSurface } from "./areas/draft";
import { BARRIER_TYPE_LIST, BARRIER_TYPES } from "./barriers";
import { BarrierDraft, barrierDraftLength } from "./barriers/draft";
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
import { Dock } from "./dock";
import { draftArea, FieldDraft } from "./fields/draft";
import { ROAD_SHAPE_LIST, ROAD_TYPE_LIST, ROAD_TYPES, type RoadShape } from "./roads";
import { choosingBend, draftLength, draftPieces, RoadDraft, setRoadShape } from "./roads/draft";
import { durationText } from "./economy/clock";
import { scaled } from "./economy/difficulty";
import { formatMoney } from "./economy/money";
import { areaPrice, barrierPrice, bridgePrice, CLEAR_COST, earthworksPrice, GATE_PRICE, plantCost, type Price, roadPrice, STRUCTURE_PRICES } from "./economy/prices";
import { lineLength } from "./planning";
import { latest, look, send } from "./protocol";
import { landProblem, mayChange } from "./protocol/fits";
import { PARKING_KINDS, STRUCTURE_LIST, type StructureKind } from "./structures";
import { Placing } from "./structures/placing";
import { ANIMAL_KINDS } from "./animals/buildings";
import { PRODUCTION_KINDS } from "./production/buildings";
import { type Action, keyOf, Shortcuts } from "./shortcuts";
import { SURFACES } from "./terrain";
import { element } from "./ui-fields";
import { icon, type IconName, TOOL_ICONS } from "./ui-icons";
import { keyCap, keyHint, keyTitle } from "./ui-keys";
import { SPECIES, SPECIES_LIST } from "./vegetation";
import { Planting } from "./vegetation/planting";
import { formatArea, inUnits, landUnit } from "./units";

interface ToolButton {
    tool: Exclude<Tool, null>;
    label: string;
    key?: Action;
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
            { tool: "field", label: "Field", key: "field" },
            ...SURFACES.map((surface, i) => ({
                tool: surface,
                label: SURFACE_LABELS[surface],
                key: i === 0 ? "ground" as const : undefined,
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
            key: i === 0 ? "roads" as const : undefined,
            swatch: ROAD_TYPES[type].surface === "asphalt" ? "#2b2c2e" : "#8a6a44",
        })),
    },
    {
        title: "Parking",
        icon: "parking",
        tools: STRUCTURE_LIST.filter(({ kind }) => PARKING_KINDS.includes(kind)).map(({ kind, label }) => ({ tool: kind, label, key: kind === "vehicle-barn" ? "parking" as const : undefined })),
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
            ...BARRIER_TYPE_LIST.map((type, i) => ({ tool: type, label: BARRIER_TYPES[type].label, key: i === 0 ? "fences" as const : undefined })),
            { tool: "gate", label: "Gate" },
        ],
    },
    {
        title: "Plants",
        icon: "plants",
        tools: [
            ...SPECIES_LIST.map((species, i) => ({ tool: species, label: SPECIES[species].label, key: i === 0 ? "plants" as const : undefined })),
            { tool: "clear-plants", label: "Clear plants", key: "clearPlants" },
        ],
    },
    {
        title: "Terrain",
        icon: "terrain",
        tools: [
            { tool: "flatten", label: "Flatten", key: "terrain" },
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
    const { shape, draft, bend } = world.resource(RoadDraft);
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
function roadDraft(world: World, buying: number): Price & { bridges: number } {
    const type = world.resource(RoadDraft).drafting;
    const sum = { cost: 0, months: 0, bridges: 0 };
    if (!type) return sum;
    for (const { points, bridge } of draftPieces(world)) {
        const length = lineLength(points);
        const { cost, months } = scaled((bridge ? bridgePrice : roadPrice)(type, length), buying);
        sum.cost += cost;
        sum.months = Math.max(sum.months, months);
        if (bridge) sum.bridges += length;
    }
    return sum;
}

/** What is being drawn costs, for the hint line, with prices `buying` times those of a normal game: per piece for what is placed one by one. */
function draftPrice(tool: Tool, buying: number, { length, road, area, volume }: { length: number; road: Price; area: number; volume: number }): string {
    const text = ({ cost, months }: Price) => (cost > 0 ? `${formatMoney(cost)}, ${durationText(months)}` : "Free");
    const say = (price: Price) => text(scaled(price, buying));
    if (isStructureTool(tool)) return say(STRUCTURE_PRICES[tool]);
    if (tool === "gate") return say(GATE_PRICE);
    if (isPlantTool(tool)) return `${formatMoney(Math.round(plantCost(tool) * buying))} each`;
    if (tool === "clear-plants") return `${formatMoney(Math.round(CLEAR_COST * buying))} per plant`;
    if (isRoadTool(tool) && road.cost > 0) return text(road);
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
            { className: "button build-tool", title: label },
            ...(swatch ? [element("span", { className: "road-swatch" })] : TOOL_ICONS[tool] ? [icon(TOOL_ICONS[tool])] : []),
            label,
            ...(key ? [keyCap(world, key)] : []),
        );
        if (key) keyTitle(world, button, `${label} ({${key}})`);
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
        const button = keyTitle(world, element("button", { className: "button build-tool" }, label), `${title} ({roadShape} for the next shape)`);
        button.addEventListener("click", () => setRoadShape(world, shape));
        return { shape, button };
    });
    const shapeRow = element(
        "div",
        { className: "build-tools road-shapes" },
        element("span", { className: "build-title" }, "Shape"),
        ...shapes.map((s) => s.button),
        keyCap(world, "roadShape"),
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
    const reset = element("button", { className: "button reset-edits", title: "Take every terrain stroke out of the plan" }, "Reset planned earthworks");
    reset.addEventListener("click", () => send(world, { type: "unplan", items: look(world, "buildMenu")?.strokes ?? [] }));
    const restore = element("button", { className: "button restore-plants", title: "Let what you cleared grow back" }, "Restore natural plants");
    restore.addEventListener("click", () => send(world, { type: "restorePlants" }));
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
    const dock = world.resource(Dock);
    /** m³ the plan moves, as last added up */
    let measured = { at: 0, volume: 0 };
    return {
        node,
        update() {
            node.hidden = dock.panel !== "build";
            if (node.hidden) return;
            const tool = build.tool;
            const menu = look(world, "buildMenu");
            if (!menu) return;
            const { sandbox, buying, markets, plough, strokes, cleared } = menu;
            const fields = world.resource(FieldDraft);
            const roads = world.resource(RoadDraft);
            const structures = world.resource(Placing);
            const areas = world.resource(AreaDraft);
            const barriers = world.resource(BarrierDraft);
            const planted = world.resource(Planting);
            const length = isRoadTool(tool)
                ? Math.round(draftLength(world))
                : isBarrierTool(tool)
                  ? Math.round(barrierDraftLength(world))
                  : 0;
            const road = roadDraft(world, buying);
            const area = isAreaTool(tool) ? formatArea(world, draftSurface(world)) : "";
            const field = tool === "field" ? Math.round(draftArea(world)) : 0;
            // Adding up the earth is not for every frame.
            const now = performance.now();
            if (isTerrainTool(tool) && now - measured.at > 150) measured = { at: now, volume: latest(world, "earthworks")?.volume ?? 0 };
            const volume = isTerrainTool(tool) ? measured.volume : 0;
            const { brushAt } = build;
            const outside = brushAt && !mayChange(world, ...brushAt) ? landProblem(world, [brushAt]) : "";
            const missing = tool === "field" ? plough : "";
            const key = [world.resource(Shortcuts).version, landUnit(world), outside, missing, build.version, fields.version, roads.version, structures.version, areas.version, barriers.version, planted.version, length, road.cost, area, field, volume, JSON.stringify(menu), ...brushRange(world)].join(":");
            if (key === shown) return;
            shown = key;
            // A tool picked up any other way (a key, the Fields panel) opens its tab.
            if (tool !== lastTool && tool) open = tabs.findIndex((t) => t.buttons.some((b) => b.tool === tool));
            lastTool = tool;
            for (const [i, { tab, row, buttons }] of tabs.entries()) {
                tab.hidden = TABS[i]!.title === "Markets" && !markets;
                tab.classList.toggle("active", i === open);
                row.hidden = i !== open;
                for (const { tool: t, button } of buttons) button.classList.toggle("active", t === tool);
            }
            for (const { shape, button } of shapes) button.classList.toggle("active", shape === roads.shape);
            shapeRow.hidden = !isRoadTool(tool);
            const brushKeys = keyHint(world, ["smallerBrush", "largerBrush"], "brush size");
            const turnKey = keyOf(world, "turn");
            const turnKeys = ` · Ctrl+wheel${turnKey ? ` or ${turnKey} / Shift+${turnKey}` : ""} rotate`;
            let text = "";
            let problem = "";
            if (tool === "field") {
                text =
                    "Click to place corners · click the first corner, double-click or Enter to close · Backspace undo · Esc cancel" +
                    (field > 0 ? ` · ${formatArea(world, field)}` : "");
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
                text = `Hold left mouse to clear trees and bushes${brushKeys} · Esc stop`;
                problem = outside;
            } else if (isStructureTool(tool)) {
                text =
                    tool !== "vehicle-barn" && PARKING_KINDS.includes(tool)
                        ? `Click to place, one after another; next to a space it joins the row${turnKeys} · Esc stop`
                        : `Click to place${turnKeys} · Esc cancel`;
                problem = structures.problem;
            } else if (isTerrainTool(tool)) {
                text = `${TERRAIN_HINTS[tool]}${brushKeys} · Esc stop`;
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
            const price = sandbox ? "" : draftPrice(tool, buying, { length, road, area: isAreaTool(tool) ? draftSurface(world) : field, volume });
            if (price) text = `${price} · ${text}`;
            message.textContent = inUnits(world, problem);
            hint.replaceChildren(text, ...(problem ? [element("br"), message] : []));
            hint.hidden = !tool;
            const clearing = tool === "clear-plants";
            brushControls.hidden = !isTerrainTool(tool) && !clearing;
            strengthControl.hidden = reset.hidden = clearing;
            restore.hidden = !clearing;
            restore.disabled = !cleared;
            [size.min, size.max] = brushRange(world).map(String) as [string, string];
            size.value = String(Math.round(brushRadius(world)));
            sizeLabel.textContent = `${Math.round(brushRadius(world))} m`;
            strength.value = String(Math.round(build.brush.strength * 100));
            strengthLabel.textContent = `${Math.round(build.brush.strength * 100)}%`;
            reset.disabled = strokes.length === 0;
        },
    };
}
