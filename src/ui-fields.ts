import type { World } from "@dylanebert/shallot";
import {
    deleteField,
    draftArea,
    Fields,
    FARMABLE_SLOPE,
    finishField,
    type FieldStats,
    polygonArea,
    renameField,
    selectField,
    setCrop,
    statsFor,
    undoCorner,
} from "./fields";
import { select, setTool } from "./build";
import { confirmRemoval, removalAsked } from "./removal";
import { Structures } from "./structures";
import { haulProblem, waitingText } from "./haul";
import { Harvest, type HarvestStatus, harvestProblem, harvestStatus, startHarvest } from "./fields/harvest";

export function element<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
    ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
}

/** A Delete button that has to be pressed twice. `refreshDeleteButtons` keeps what it says current. */
export function deleteButton(world: World, subject: string, title: string, remove: () => void): HTMLButtonElement {
    const button = element("button", { className: "button danger delete", title: `${title} (Del). Nothing is paid back` }, "Delete");
    button.dataset.subject = subject;
    button.addEventListener("click", () => {
        if (confirmRemoval(world, subject)) remove();
    });
    return button;
}

export function refreshDeleteButtons(world: World, within: readonly HTMLElement[]): void {
    for (const node of within)
        for (const button of node.querySelectorAll<HTMLElement>(".delete")) {
            const text = removalAsked(world, button.dataset.subject!) ? "Sure?" : "Delete";
            if (button.textContent !== text) button.textContent = text;
        }
}

/** "1.24 ha" for large areas, "830 m²" for small ones. */
export function formatArea(m2: number): string {
    return m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha` : `${Math.round(m2)} m²`;
}

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

function describe(value: number, labels: [number, string][]): string {
    for (const [limit, label] of labels) if (value < limit) return label;
    return labels[labels.length - 1]![1];
}

/** The Fields section of the side panel: draw button, drawing hints, field list. */
export function fieldsSection(world: World): { node: HTMLElement; update(): void } {
    const state = world.resource(Fields);
    const draw = element("button", { className: "button primary" }, "Draw field");
    draw.addEventListener("click", () => setTool(world, "field"));
    const finish = element("button", { className: "button" }, "Finish");
    finish.addEventListener("click", () => finishField(world));
    const undo = element("button", { className: "button" }, "Undo");
    undo.addEventListener("click", () => undoCorner(world));
    const actions = element("div", { className: "field-actions" }, draw, finish, undo);

    const hint = element("div", { className: "hint field-hint" });
    const message = element("div", { className: "field-message" });
    const list = element("div", { className: "field-list" });
    const node = element(
        "div",
        { className: "section fields" },
        element("div", { className: "section-title" }, "Fields"),
        actions,
        hint,
        message,
        list,
    );

    let shownVersion = -1;
    let shownArea = "";
    return {
        node,
        update() {
            const drawing = state.mode === "drawing";
            if (drawing) {
                // The live area follows the cursor, so it refreshes every frame.
                const area = draftArea(world);
                const text =
                    `${state.draft.length} corner${state.draft.length === 1 ? "" : "s"}` +
                    (area > 0 ? ` · ${formatArea(area)}` : "");
                if (text !== shownArea) {
                    shownArea = text;
                    hint.textContent =
                        `${text}. Click the ground to add corners; click the first corner, ` +
                        "double-click or press Enter to finish. Backspace: undo · Esc: cancel.";
                }
            }
            if (state.version === shownVersion) return;
            shownVersion = state.version;
            draw.textContent = drawing ? "Cancel" : "Draw field";
            finish.hidden = !drawing;
            undo.hidden = !drawing;
            finish.disabled = state.draft.length < 3;
            undo.disabled = state.draft.length === 0;
            if (!drawing) {
                shownArea = "";
                hint.textContent =
                    state.list.length === 0
                        ? "Plan a field by clicking points on the terrain (or press F)."
                        : "Click a field on the map or in the list to see its details.";
            }
            message.textContent = state.message;
            message.hidden = !state.message;

            list.replaceChildren(
                ...state.list.map((field) => {
                    const row = element(
                        "button",
                        { className: `field-row${field.id === state.selected ? " selected" : ""}` },
                        element("span", { className: "swatch" }),
                        element(
                            "span",
                            { className: "field-name" },
                            field.name,
                            ...(field.crop ? [element("span", { className: "tag" }, field.crop)] : []),
                        ),
                        element("span", { className: "field-size" }, formatArea(polygonArea(field.points))),
                    );
                    (row.firstChild as HTMLElement).style.background = hex(field.color);
                    row.addEventListener("click", () =>
                        select(world, field.id === state.selected ? null : { kind: "field", id: field.id }),
                    );
                    return row;
                }),
            );
        },
    };
}

function bar(parts: { value: number; color: string; label: string }[]): HTMLElement {
    const node = element("div", { className: "bar" });
    for (const part of parts) {
        const segment = element("span", { title: `${part.label} ${part.value.toFixed(0)}%` });
        segment.style.width = `${part.value}%`;
        segment.style.background = part.color;
        node.append(segment);
    }
    return node;
}

export function row(label: string, value: string | Node, title = ""): HTMLElement {
    return element(
        "div",
        { className: "stat-row", title },
        element("span", { className: "stat-label" }, label),
        element("span", { className: "stat-value" }, value),
    );
}

function soilRows(stats: FieldStats): HTMLElement[] {
    const soil = stats.soil;
    if (!soil) return [row("Soil", "None: the field is under water")];
    return [
        row("Texture", soil.texture),
        element(
            "div",
            { className: "soil-mix" },
            bar([
                { value: soil.sand, color: "#d9b56a", label: "Sand" },
                { value: soil.silt, color: "#a88a68", label: "Silt" },
                { value: soil.clay, color: "#7a5640", label: "Clay" },
            ]),
            element(
                "div",
                { className: "legend" },
                `Sand ${soil.sand.toFixed(0)}% · Silt ${soil.silt.toFixed(0)}% · Clay ${soil.clay.toFixed(0)}%`,
            ),
        ),
        row(
            "pH",
            `${soil.ph.toFixed(1)} · ${describe(soil.ph, [
                [5.5, "acidic"],
                [6.5, "slightly acidic"],
                [7.3, "neutral"],
                [7.9, "slightly alkaline"],
                [99, "alkaline"],
            ])}`,
        ),
        row("Organic matter", `${soil.organic.toFixed(1)}%`),
        row(
            "Moisture",
            describe(soil.moisture, [
                [0.25, "dry"],
                [0.45, "moderate"],
                [0.65, "moist"],
                [0.85, "wet"],
                [2, "waterlogged"],
            ]),
        ),
        row(
            "Drainage",
            describe(soil.drainage, [
                [0.25, "poor"],
                [0.5, "moderate"],
                [0.75, "good"],
                [2, "free draining"],
            ]),
        ),
    ];
}

function harvestText(world: World, id: number, status: Exclude<HarvestStatus, { state: "none" }>): string {
    switch (status.state) {
        case "waiting":
            return waitingText(world, world.resource(Harvest).harvesters.get(id)!.vehicle);
        case "travelling":
            return "Combine driving to the field…";
        case "harvesting":
            return `Harvesting… ${Math.floor(status.progress * 100)}%`;
        case "returning":
            return "Harvested · combine returning to its barn";
        case "done":
            return "Harvested";
    }
}

/** The card for the selected field: name, size, terrain, soil, fertility, crops, warnings. */
export function fieldCard(world: World): { node: HTMLElement; update(terrainVersion: number): void } {
    const state = world.resource(Fields);
    const node = element("div", { className: "field-card" });
    node.hidden = true;
    let shown = "";
    /** live harvest readout, updated every frame without rebuilding the card */
    let harvestLine: { node: HTMLElement; id: number } | null = null;
    return {
        node,
        update(terrainVersion) {
            if (harvestLine) {
                const status = harvestStatus(world, harvestLine.id);
                if (status.state !== "none") harvestLine.node.textContent = harvestText(world, harvestLine.id, status);
            }
            // Barns change whether a combine is free to harvest.
            const key = `${state.selected}:${state.version}:${terrainVersion}:${world.resource(Structures).version}`;
            if (key === shown) return;
            shown = key;
            const field = state.list.find((f) => f.id === state.selected);
            const stats = field ? statsFor(world, field.id) : null;
            node.hidden = !field || !stats;
            if (!field || !stats) return;

            const name = element("input", { className: "control-input field-title", value: field.name, maxLength: 40 });
            name.style.borderColor = hex(field.color);
            name.addEventListener("change", () => renameField(world, field.id, name.value));
            name.addEventListener("keydown", (event) => {
                if (event.key === "Enter") name.blur();
            });
            const remove = deleteButton(world, `field ${field.id}`, "Delete this field", () => deleteField(world, field.id));
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => selectField(world, 0));

            const fertility = stats.soil?.fertility ?? 0;
            const fertilityBar = bar([
                {
                    value: fertility,
                    color: fertility >= 60 ? "#9be37a" : fertility >= 40 ? "#f3c969" : "#f07a6a",
                    label: "Fertility",
                },
            ]);

            const wheat = element("input", { type: "checkbox", checked: field.crop === "wheat" });
            wheat.addEventListener("change", () => setCrop(world, field.id, wheat.checked ? "wheat" : null));
            const fit = stats.crops.some((crop) => crop.name === "Wheat");
            const cropRow = element(
                "label",
                { className: "switch-row", title: "Grow wheat on this field" },
                wheat,
                element("span", { className: "switch" }),
                element("span", {}, "Wheat"),
                element(
                    "span",
                    { className: `fit ${fit ? "good" : "poor"}` },
                    fit ? "Suggested for this soil" : "Poor fit for this soil",
                ),
            );

            const harvestRows = (id: number, crop: string | null): HTMLElement[] => {
                harvestLine = null;
                if (crop !== "wheat") return [];
                const status = harvestStatus(world, id);
                if (status.state === "none") {
                    const problem = harvestProblem(world, id);
                    const button = element(
                        "button",
                        { className: "button primary harvest", disabled: problem !== null, title: problem ?? "" },
                        "Harvest with combine",
                    );
                    button.addEventListener("click", () => startHarvest(world, id));
                    if (!problem) return [button];
                    return [button, element("div", { className: "field-hint harvest-hint" }, problem)];
                }
                const line = element("div", { className: "harvest-status" });
                line.textContent = harvestText(world, id, status);
                if (status.state === "done") return [line];
                harvestLine = { node: line, id };
                const problem = haulProblem(world);
                return problem ? [line, element("div", { className: "field-hint muted" }, `${problem}.`)] : [line];
            };

            node.replaceChildren(
                element("div", { className: "card-head" }, name, remove, close),
                element("div", { className: "card-section" }, "Crop"),
                cropRow,
                ...harvestRows(field.id, field.crop),
                element("div", { className: "card-section" }, "Size"),
                row("Area", formatArea(stats.area), `${Math.round(stats.area).toLocaleString()} m² on the map`),
                row("Surface area", formatArea(stats.surfaceArea), "Following the ground's slope"),
                row("Perimeter", `${stats.perimeter.toFixed(0)} m`),
                element("div", { className: "card-section" }, "Terrain"),
                row(
                    "Elevation",
                    `${stats.elevation.min.toFixed(1)} to ${stats.elevation.max.toFixed(1)} m (mean ${stats.elevation.mean.toFixed(1)})`,
                ),
                row("Slope", `${stats.slope.mean.toFixed(1)}° mean · ${stats.slope.max.toFixed(1)}° max`),
                row(
                    "Farmable",
                    pct(stats.farmable),
                    `Dry land below the rock line with a slope under ${FARMABLE_SLOPE}°`,
                ),
                ...(stats.water > 0 ? [row("Under water", pct(stats.water))] : []),
                element("div", { className: "card-section" }, "Soil (simulated)"),
                ...soilRows(stats),
                element("div", { className: "card-section" }, "Fertility"),
                element("div", { className: "fertility" }, fertilityBar, element("span", {}, `${fertility} / 100`)),
                element("div", { className: "card-section" }, "Suggested crops"),
                element(
                    "div",
                    { className: "crops" },
                    ...(stats.crops.length
                        ? stats.crops.map((crop) =>
                              element(
                                  "span",
                                  { className: "crop", title: `Suitability ${pct(crop.suitability)}` },
                                  crop.name,
                              ),
                          )
                        : [element("span", { className: "muted" }, "Nothing grows well here")]),
                ),
                ...(stats.warnings.length
                    ? [
                          element(
                              "ul",
                              { className: "warnings" },
                              ...stats.warnings.map((warning) => element("li", {}, warning)),
                          ),
                      ]
                    : []),
            );
        },
    };
}
