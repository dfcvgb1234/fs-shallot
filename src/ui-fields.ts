import type { World } from "@dylanebert/shallot";
import { formatMoney } from "./economy/money";
import { type Crop, CROP_TYPES, cropMonths, FARMABLE_SLOPE, type FieldStats } from "./fields";
import { amountText, seedOf } from "./goods";
import { setTool } from "./build";
import { Dock } from "./dock";
import { look, type PanelData, send } from "./protocol";
import { confirmRemoval, removalAsked } from "./removal";
import { pick, picked } from "./selection";
import { keyTitle } from "./ui-keys";
import { soilFactor, TILLAGE } from "./fields/tillage";
import { TREATMENTS } from "./fields/treatment";
import { TILLAGE_GAIN } from "./vehicles";
import { inUse, rotationPicker, rotationRows, rotationsPage, rotationStatus } from "./ui-rotations";
import { grassWork, swardRows } from "./ui-grass";
import { contractRows } from "./ui-contracts";
import { sampleRow } from "./ui-overlays";
import { weatherRows } from "./ui-weather";
import { irrigationRows } from "./ui-water";

/** What the card of a field is given to show. */
export type FieldData = PanelData<"field">;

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
export function deleteButton(world: World, subject: string, title: string, remove: () => void, label = "Delete"): HTMLButtonElement {
    const button = element("button", { className: "button danger delete" }, label);
    keyTitle(world, button, `${title}${label === "Delete" ? " ({remove})" : ""}. Nothing is paid back`);
    button.dataset.subject = subject;
    button.dataset.label = label;
    button.addEventListener("click", () => {
        if (confirmRemoval(world, subject)) remove();
    });
    return button;
}

export function refreshDeleteButtons(world: World, within: readonly HTMLElement[]): void {
    for (const node of within)
        for (const button of node.querySelectorAll<HTMLElement>(".delete")) {
            const text = removalAsked(world, button.dataset.subject!) ? "Sure?" : button.dataset.label!;
            if (button.textContent !== text) button.textContent = text;
        }
}

/** "1.24 ha" for large areas, "830 m²" for small ones. */
export function formatArea(m2: number): string {
    return m2 >= 10000 ? `${(m2 / 10000).toFixed(2)} ha` : `${Math.round(m2)} m²`;
}

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;
/** "2.4 t" */
export const tonnes = (kg: number) => `${(kg / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} t`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

function describe(value: number, labels: [number, string][]): string {
    for (const [limit, label] of labels) if (value < limit) return label;
    return labels[labels.length - 1]![1];
}

/**
 * The dock's Fields panel. One page has every field with its size and what it is up to, tick boxes to give many a
 * rotation at once, and the button that draws a new one; the other has the rotations.
 */
export function fieldsPanel(world: World): { node: HTMLElement; update(): void } {
    const dock = world.resource(Dock);
    const draw = keyTitle(world, element("button", { className: "button primary draw-field" }, "Draw field"), "Draw a new field on the map ({field})");
    draw.addEventListener("click", () => setTool(world, "field"));
    const hint = element("div", { className: "hint" }, "No fields yet. Draw one by clicking its corners on the map.");
    const list = element("div", { className: "list-rows field-list" });

    /** the fields as last looked at */
    let fields: PanelData<"fields"> = [];
    const ticked = new Set<number>();
    /** the rotation to give the ticked fields */
    let give: number | null = null;
    const tickAll = element("input", { type: "checkbox", className: "tick-all", title: "Tick every field" });
    tickAll.addEventListener("change", () => {
        ticked.clear();
        if (tickAll.checked) for (const { id } of fields) ticked.add(id);
        tickAll.blur();
    });
    const count = element("span", { className: "tick-count" });
    const choice = element("span", { className: "assign-choice" });
    const assign = element("button", { className: "button primary assign" }, "Assign");
    assign.addEventListener("click", () => {
        if (give === null) return;
        send(world, { type: "assignRotation", fields: [...ticked], rotation: give });
        ticked.clear();
    });
    const bar = element("div", { className: "assign-bar" }, element("label", { className: "tick-label" }, tickAll, count), choice, assign);

    const page = element("div", { className: "fields-page" }, hint, bar, list);
    const plans = rotationsPage(world);
    let tab: "fields" | "rotations" = "fields";
    const tabs = (["fields", "rotations"] as const).map((name) => {
        const button = element("button", { className: "button panel-tab" }, name === "fields" ? "Fields" : "Rotations");
        button.addEventListener("click", () => (tab = name));
        return { name, button };
    });
    const node = element(
        "div",
        { className: "sheet list-panel fields-panel", hidden: true },
        element("div", { className: "card-head" }, element("div", { className: "panel-tabs" }, ...tabs.map((t) => t.button)), draw),
        page,
        plans.node,
    );

    const fieldLine = (field: (typeof fields)[number]) => {
        const swatch = element("span", { className: "swatch" });
        swatch.style.background = hex(field.color);
        const tags = field.stamps.map(({ text, tone, title }) => {
            const tag = element("span", { className: "tag", title: title ?? "" }, text);
            tag.dataset.tone = tone;
            return tag;
        });
        const tick = element("input", { type: "checkbox", className: "tick", checked: ticked.has(field.id), ariaLabel: `Tick ${field.name}` });
        tick.addEventListener("change", () => {
            if (tick.checked) ticked.add(field.id);
            else ticked.delete(field.id);
            tick.blur();
        });
        const chosen = field.id === picked(world, "field");
        const row = element(
            "button",
            { className: `field-row${chosen ? " selected" : ""}` },
            swatch,
            element("span", { className: "field-name" }, field.name, ...(field.rotation === null ? [] : [element("span", { className: "field-rotation" }, field.rotation)])),
            element("span", { className: "field-tags" }, ...tags),
            element("span", { className: "field-size" }, formatArea(field.size)),
        );
        row.addEventListener("click", () => pick(world, chosen ? null : { kind: "field", id: field.id }));
        return element("div", { className: "field-line" }, tick, row);
    };
    let shown = "";
    let choiceShown = "";
    return {
        node,
        update() {
            node.hidden = dock.panel !== "fields";
            if (node.hidden) return;
            for (const { name, button } of tabs) button.classList.toggle("active", name === tab);
            page.hidden = tab !== "fields";
            plans.node.hidden = tab !== "rotations";
            if (tab === "rotations") return plans.update();

            const [there, rotations] = [look(world, "fields"), look(world, "rotations")];
            if (!there || !rotations) return;
            fields = there;
            for (const id of ticked) if (!fields.some((f) => f.id === id)) ticked.delete(id);
            bar.hidden = fields.length === 0;
            tickAll.checked = ticked.size > 0 && ticked.size === fields.length;
            tickAll.indeterminate = ticked.size > 0 && ticked.size < fields.length;
            count.textContent = ticked.size ? `${ticked.size} ticked` : "Tick fields to give them a rotation";
            choice.hidden = assign.hidden = ticked.size === 0;
            const choices = rotations.map((r) => `${r.id}${r.name}`).join();
            if (choices !== choiceShown && !inUse(bar)) {
                choiceShown = choices;
                if (give === null || !(give === 0 || rotations.some((r) => r.id === give))) give = rotations[0]?.id ?? 0;
                choice.replaceChildren(rotationPicker(rotations, "assign-pick", give, (id) => (give = id)));
            }

            const key = JSON.stringify([fields, [...ticked], picked(world, "field")]);
            if (key === shown) return;
            shown = key;
            hint.hidden = fields.length > 0;
            const top = list.scrollTop;
            list.replaceChildren(...fields.map(fieldLine));
            list.scrollTop = top;
        },
    };
}

/** What a field has been given, how weedy it is, and a button for each treatment there is a machine for. */
function careRows(world: World, field: FieldData): HTMLElement[] {
    const { id, growth, fertilized, stands, treat } = field;
    const rows: HTMLElement[] = [];
    if (stands || fertilized) rows.push(row("Fertilizer", fertilized ? `${TREATMENTS[fertilized].name.split(" ")[0]} · +${pct(TREATMENTS[fertilized].gain)} yield` : "None", "A crop can be fertilized once"));
    if (stands) {
        const { cover, lost, sprayed } = growth!.weeds;
        const state = cover > 0 ? `On ${pct(cover)} of the ground` : sprayed ? "Sprayed" : "None";
        rows.push(row("Weeds", `${state}${lost > 0 ? ` · ${pct(lost)} of the yield lost` : ""}`, "The longer they stand, the more of the yield they take. Ploughing and growing something else each year keep them down"));
    }
    if (stands && field.note && !field.rotation) rows.push(element("div", { className: "field-hint harvest-hint" }, `${field.note}.`));
    if (field.states.treat === "waiting") {
        const cancel = element("button", { className: "button cancel-treatment", title: "Take the field out of the queue" }, "Cancel treatment");
        cancel.addEventListener("click", () => send(world, { type: "cancelWork", field: id, work: "treat" }));
        // One that a rotation ordered would only be ordered again.
        return [...rows, ...(field.rotation ? [] : [cancel])];
    }
    for (const { treatment, problem, need, part } of treat?.list ?? []) {
        const { name, gain, good } = TREATMENTS[treatment];
        const button = element(
            "button",
            { className: "button treat", disabled: problem !== null, title: problem ?? (treatment === "herbicide" ? "Weeds wither within days and stay away until the harvest" : "It adds to this harvest alone") },
            `${name}${gain ? ` · +${pct(gain)}` : ""}${need > 0 ? ` · ${amountText(good, need)}` : ""}`,
        );
        button.dataset.treatment = treatment;
        button.addEventListener("click", () => send(world, { type: "treat", field: id, treatment }));
        rows.push(button);
        if (problem) rows.push(element("div", { className: "field-hint muted" }, `${name}: ${problem.replace(/^./, (c) => c.toLowerCase())}.`));
        if (part) rows.push(element("div", { className: "field-hint muted" }, `${part}.`));
    }
    if (treat?.none) rows.push(element("div", { className: "field-hint muted" }, "A spreader or sprayer from the shop fertilizes crops, and a sprayer clears weeds too."));
    return rows;
}

const WORKED = { plough: "Ploughed", cultivator: "Cultivated", "disc-harrow": "Harrowed" };

/** The state of a bare field's soil, and what it adds to the next crop. */
function soilText(field: Pick<FieldData, "soil" | "workedBy">): string {
    if (field.soil === "unbroken") return "Unploughed";
    if (field.soil === "stubble") return "Stubble";
    const gain = soilFactor(field) - 1;
    const worked = field.workedBy ? WORKED[field.workedBy] : "Tilled";
    return `${worked}${field.soil === "fine" ? ", seedbed" : ""}${gain > 0 ? ` · +${pct(gain)} yield` : ""}`;
}

/** Rows for a bare field's soil: how it is, and a button for each kind of tool there is that can work it now. */
function soilWorkRows(world: World, field: FieldData): HTMLElement[] {
    const { id, straw, till } = field;
    const rows = [row("Ground", soilText(field), "New ground has to be ploughed, and stubble worked, before anything is sown. A plough adds the most to the next crop, and a seedbed adds to that")];
    if (straw) {
        rows.push(row("Straw", `${tonnes(straw.kg)} in rows`, "It can be baled and sold. Working the soil turns it under"));
        if (!field.rotation) {
            const { problem } = straw;
            const button = element("button", { className: "button bale", disabled: problem !== null, title: problem ?? "A tractor fetches the baler and presses the straw into bales" }, "Bale straw");
            button.addEventListener("click", () => send(world, { type: "bale", field: id }));
            rows.push(button);
            const missing = problem ?? straw.missing;
            if (missing) rows.push(element("div", { className: "field-hint muted" }, `${missing}.`));
        }
    }
    const rough = field.soil === "stubble" || field.soil === "unbroken";
    for (const { tool: category, problem } of till?.tools ?? []) {
        const { verb, tool } = TILLAGE[category];
        const button = element(
            "button",
            { className: `button till${rough ? " primary" : ""}`, disabled: problem !== null, title: problem ?? `A tractor fetches the ${tool} and works the field with it` },
            `${verb} · +${pct(TILLAGE_GAIN[category])}`,
        );
        button.addEventListener("click", () => send(world, { type: "till", field: id, tool: category }));
        rows.push(button);
    }
    if (till?.missing) rows.push(element("div", { className: "field-hint harvest-hint" }, `${till.missing}.`));
    return rows;
}

/** What was last picked to sow, by the field's id, in each world. */
const Picked = { create: () => new Map<number, Crop>() };

/** Rows for sowing a bare field: every crop with its months, yield and seed, and the button. */
function sowRows(world: World, field: FieldData, again: () => void): HTMLElement[] {
    const { id, note, sow: data, unsampled } = field;
    if (!data) return [];
    const { crop: chosen, problem, seed, part, total } = data;
    const known = unsampled.length === 0;
    const rows = data.crops.map(({ crop, now, suits, yield: gives }) => {
        const { name } = CROP_TYPES[crop];
        const [fit, label] = suits > 0.75 ? ["good", "Suits this soil"] : suits > 0.4 ? ["fair", "Fair on this soil"] : ["poor", "Poor on this soil"];
        const button = element(
            "button",
            { className: `crop-row${crop === chosen ? " active" : ""}${now ? "" : " off-season"}`, title: `Pick ${name.toLowerCase()}` },
            element("span", { className: "crop-name" }, name),
            element("span", { className: known ? `fit ${fit}` : "fit" }, known ? label : ""),
            element("span", { className: "crop-months" }, cropMonths(crop)),
            element("span", { className: "crop-yield" }, gives === null ? "" : perHectare(gives, crop)),
        );
        button.addEventListener("click", () => {
            world.resource(Picked).set(id, crop);
            again();
        });
        return button;
    });
    const sow = element(
        "button",
        { className: "button primary sow", disabled: problem !== null, title: problem ?? "A tractor fetches the seed drill and sows the field" },
        `Sow ${CROP_TYPES[chosen].name.toLowerCase()}${seed > 0 ? ` · ${amountText(seedOf(chosen), seed)} of seed` : ""}`,
    );
    sow.addEventListener("click", () => send(world, { type: "sow", field: id, crop: chosen }));
    return [
        ...(note ? [element("div", { className: "field-hint harvest-hint" }, `${note}.`)] : []),
        ...rows,
        sow,
        ...(problem ? [element("div", { className: "field-hint harvest-hint" }, `${problem}.`)] : []),
        ...(part ? [element("div", { className: "field-hint muted" }, `${part}.`)] : []),
        element("div", { className: "field-hint muted" }, known ? `About ${chosen === "grass" ? `${amountText("hay", total)} of hay in each of up to three cuts a year` : liters(total)}, worth ${formatMoney((total / 1000) * CROP_TYPES[chosen].price)} at usual prices.` : "A soil sample tells which crop does best here."),
    ];
}

const liters = (v: number) => `${(Math.round(v / 100) * 100).toLocaleString("en")} L`;
/** "7,400 L/ha", or of grass what each cut gives. */
export const perHectare = (perMeter: number, crop: Crop) => `${(Math.round(perMeter * 100) * 100).toLocaleString("en")} ${crop === "grass" ? "kg/ha a cut" : "L/ha"}`;

/** What a crop will give, or what of it is lost where the soil isn't known, as a row's label and value; null when there is nothing to tell. */
function expected({ growth }: FieldData): [label: string, value: string, title?: string] | null {
    if (!growth) return null;
    const { expected, lost, worth } = growth.live;
    if (growth.sward) {
        if (expected === null) return null;
        const poorer = growth.sward.poorer ? ". It gives less the longer it stands now" : "";
        return ["Expected", `${amountText("hay", Math.round(expected / 10) * 10)} of hay${lost >= 0.005 ? ` · ${pct(lost)} lost` : ""}`, `Worth ${formatMoney(worth)} at usual prices${poorer}`];
    }
    if (expected === null) return lost > 0 ? ["Lost", pct(lost)] : null;
    return ["Expected", `${liters(expected)}${lost > 0 ? ` · ${pct(lost)} lost` : ""}`];
}

/** Rows for a crop that is growing: how far it is, and what it will give. */
function growthRows(field: FieldData): HTMLElement[] {
    const { growth } = field;
    if (!growth) return [];
    const gives = expected(field);
    const last = gives ? [row(...gives)] : [];
    last[0]?.classList.add("expected");
    if (growth.sward) return swardRows(field, last);
    const rows = [row("Growing", CROP_TYPES[growth.crop].name)];
    if (field.states.harvest !== "none") return rows;
    rows.push(row("Stage", growth.stage));
    if (growth.harvest) rows.push(row("Harvest", growth.harvest, "Left standing longer, it gives less and less, and is lost after two months"));
    return [...rows, ...last];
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

/** For each kind of work being done on a field, a button that sends another machine, and why it can't if so. */
function helpRows(world: World, { id, help }: FieldData): HTMLElement[] {
    return help.flatMap(({ machine, problem }) => {
        const button = element("button", { className: "button send-help", disabled: problem !== null, title: problem ?? "It takes over part of what is left of the field" }, `Send another ${machine}`);
        button.addEventListener("click", () => send(world, { type: "sendHelp", field: id, machine }));
        return [button, ...(problem ? [element("div", { className: "field-hint muted" }, `${problem}.`)] : [])];
    });
}

function closeButton(world: World): HTMLElement {
    const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
    close.addEventListener("click", () => pick(world, null));
    return close;
}

/** A neighbour's field: whose it is and what grows there, and the way to the land it is on. */
function neighbourRows(world: World, field: FieldData, { name, crop, stage, previous, plot, contract }: NonNullable<FieldData["neighbour"]>): HTMLElement[] {
    const { stats } = field;
    const show = element("button", { className: "button show-land", title: "The land this field is on, and what it is worth" }, "Show the land");
    show.addEventListener("click", () => pick(world, { kind: "plot", id: plot }));
    return [
        element("div", { className: "card-head" }, element("span", { className: "card-title" }, `${name}’s field`), closeButton(world)),
        row("Growing", crop ? CROP_TYPES[crop].name : "Nothing now"),
        ...(stage ? [row("Stage", stage)] : previous ? [row("Before", CROP_TYPES[previous].name)] : []),
        row("Area", formatArea(stats.area)),
        row("Soil", stats.soil?.texture ?? "None"),
        row("Fertility", `${stats.soil?.fertility ?? 0} / 100`),
        ...(contract ? contractRows(world, contract, field.note, helpRows(world, field)) : []),
        ...(plot ? [show] : []),
    ];
}

/** Rows for what grows on the player's field, or is done there, with the buttons for what can be. */
function cropRows(world: World, field: FieldData, again: () => void): HTMLElement[] {
    const { id, states, bare, rotation, bales, growth } = field;
    const { sow, till, harvest, treat, water, bale, mow } = states;
    // What it says is kept current by the card.
    const line = () => element("div", { className: "harvest-status work-line" }, field.work);
    const cancel = (work: "sow" | "till" | "bale", className: string, text: string, title = "Take the field out of the queue") => {
        const button = element("button", { className: `button ${className}`, title }, text);
        button.addEventListener("click", () => send(world, { type: "cancelWork", field: id, work }));
        return button;
    };
    const turns = rotationRows(world, field);
    // One that a rotation ordered would only be ordered again.
    if (till !== "none" && till !== "returning") return [...turns, line(), ...(till === "waiting" && !rotation ? [cancel("till", "cancel-tilling", "Cancel")] : [])];
    if (field.treating && !field.stands) return [...turns, line()];
    const baled = bale === "none" || bale === "returning";
    if (bales || !baled)
        return [
            ...turns,
            line(),
            ...(bales?.problem ? [element("div", { className: "field-hint harvest-hint" }, `${bales.problem}.`)] : []),
            ...(bale === "waiting" && !rotation ? [cancel("bale", "cancel-baling", "Cancel")] : []),
            ...(bales && baled ? [deleteButton(world, `bales on field ${id}`, "Throw the bales on this field away", () => send(world, { type: "clearBales", field: id }), "Clear bales")] : []),
        ];
    const rows = [...turns, ...(bare && harvest !== "returning" ? [] : growthRows(field))];
    if ([sow, till, harvest, bale, mow, treat, water].some((state) => state !== "none")) {
        rows.push(line());
        if (field.haulProblem) rows.push(element("div", { className: "field-hint muted" }, `${field.haulProblem}.`));
    }
    if (bare) rows.push(...soilWorkRows(world, field));
    if (bare ? field.soil === "worked" || field.soil === "fine" : !field.beingSown && harvest === "none" && (mow === "none" || mow === "returning")) rows.push(...careRows(world, field), ...irrigationRows(world, field));
    if (rotation) {
        rows.push(...rotationStatus(world, field));
        if (bare || sow === "waiting") return rows;
    } else if (sow === "waiting") return [...rows, cancel("sow", "cancel-sowing", "Cancel sowing", "Take the field out of the queue and get the seed's price back")];
    if (!rotation) rows.push(...helpRows(world, field));
    if (bare) return [...rows, ...sowRows(world, field, again)];
    if (growth?.sward) return field.beingSown ? rows : [...rows, ...grassWork(world, field)];
    if (!rotation && harvest === "none" && !field.beingSown && growth?.ripe) {
        const problem = field.harvestProblem;
        const button = element("button", { className: "button primary harvest", disabled: problem !== null, title: problem ?? "" }, "Harvest with combine");
        button.addEventListener("click", () => send(world, { type: "harvest", field: id }));
        rows.push(button);
        if (problem) rows.push(element("div", { className: "field-hint harvest-hint" }, `${problem}.`));
    }
    rows.push(deleteButton(world, `crop on field ${id}`, "Clear the crop off this field", () => send(world, { type: "clearCrop", field: id }), "Plough under"));
    return rows;
}

/** Rows for the player's own field: name, crop, size, terrain, soil, fertility, warnings. */
function ownRows(world: World, field: FieldData, again: () => void): HTMLElement[] {
    const { id, stats, unsampled } = field;
    const name = element("input", { className: "control-input field-title", type: "text", value: field.name, maxLength: 40 });
    name.style.borderColor = hex(field.color);
    name.addEventListener("change", () => send(world, { type: "renameField", field: id, name: name.value }));
    name.addEventListener("keydown", (event) => {
        if (event.key === "Enter") name.blur();
    });
    const remove = deleteButton(world, `field ${id}`, "Delete this field", () => send(world, { type: "removeField", field: id }));

    const known = unsampled.length === 0;
    const warnings = [...stats.warnings, ...(known ? stats.soilWarnings : [])];
    const fertility = stats.soil?.fertility ?? 0;
    const fertilityBar = bar([{ value: fertility, color: fertility >= 60 ? "#5f7a34" : fertility >= 40 ? "#c08a24" : "#a63d2a", label: "Fertility" }]);
    return [
        element("div", { className: "card-head" }, name, remove, closeButton(world)),
        element("div", { className: "card-section" }, "Crop"),
        ...cropRows(world, field, again),
        ...weatherRows(field.weather),
        element("div", { className: "card-section" }, "Size"),
        row("Area", formatArea(stats.area), `${Math.round(stats.area).toLocaleString()} m² on the map`),
        row("Surface area", formatArea(stats.surfaceArea), "Following the ground's slope"),
        row("Perimeter", `${stats.perimeter.toFixed(0)} m`),
        element("div", { className: "card-section" }, "Terrain"),
        row("Elevation", `${stats.elevation.min.toFixed(1)} to ${stats.elevation.max.toFixed(1)} m (mean ${stats.elevation.mean.toFixed(1)})`),
        row("Slope", `${stats.slope.mean.toFixed(1)}° mean · ${stats.slope.max.toFixed(1)}° max`),
        row("Farmable", pct(stats.farmable), `Dry land below the rock line with a slope under ${FARMABLE_SLOPE}°`),
        ...(stats.water > 0 ? [row("Under water", pct(stats.water))] : []),
        element("div", { className: "card-section" }, "Soil (simulated)"),
        ...(known
            ? [...soilRows(stats), element("div", { className: "card-section" }, "Fertility"), element("div", { className: "fertility" }, fertilityBar, element("span", {}, `${fertility} / 100`))]
            : unsampled.flatMap((plot) => sampleRow(world, plot))),
        ...(warnings.length ? [element("ul", { className: "warnings" }, ...warnings.map((warning) => element("li", {}, warning)))] : []),
    ];
}

/** What the card of a field is made anew for: all but what is written in place, as its buttons have to stay put for a click. */
function lasting({ work: _, growth, neighbour, ...rest }: FieldData): unknown[] {
    const { live, ...crop } = growth ?? {};
    const { contract, ...other } = neighbour ?? {};
    return [rest, crop, live && [live.expected === null, live.lost > 0], other, contract && { ...contract, progress: "" }];
}

/**
 * Whether a card has something else on it than what is picked now, whose data (`known`) may still be on its way. It is put
 * away then, as its buttons would do things to the other. While only the latest of the same is on its way it stays.
 */
export function outdated(node: HTMLElement, id: number | string, known: unknown): boolean {
    if (known !== undefined) node.dataset.of = String(id);
    if (node.dataset.of === String(id)) return false;
    node.hidden = true;
    return true;
}

/** The card for the selected field. */
export function fieldCard(world: World): { node: HTMLElement; update(): void } {
    const node = element("div", { className: "field-card" });
    node.hidden = true;
    let shown = "";
    /** id of the field on the card */
    let cardOf = 0;
    const write = (selector: string, text: string) => {
        const line = node.querySelector(selector);
        if (line && line.textContent !== text) line.textContent = text;
    };
    const update = () => {
        const id = picked(world, "field");
        const field = id ? look(world, "field", { id, crop: world.resource(Picked).get(id) ?? null }) : null;
        if (outdated(node, id, field)) shown = "";
        if (field === undefined) return;
        if (field && cardOf === id) {
            write(".work-line", field.work);
            write(".contract-progress", field.neighbour?.contract?.progress ?? "");
            write(".expected .stat-value", expected(field)?.[1] ?? "");
        }
        const key = field ? JSON.stringify(lasting(field)) : "";
        // A list that is open, or a name being typed, stays as long as it is this field's.
        if (key === shown || (cardOf === id && field && inUse(node))) return;
        shown = key;
        cardOf = id;
        node.hidden = !field;
        if (field) node.replaceChildren(...(field.neighbour ? neighbourRows(world, field, field.neighbour) : ownRows(world, field, update)));
    };
    return { node, update };
}
