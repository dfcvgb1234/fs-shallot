import type { World } from "@dylanebert/shallot";
import { DAYS_PER_MONTH, monthText, today } from "./economy/clock";
import { canAfford, formatMoney } from "./economy/money";
import { beingSown, cancelSowing, expectedYield, fieldBusy, seedNeed, sowProblem, type SowStatus, sowStatus, startSowing } from "./fields/sowing";
import {
    type Crop,
    CROP_TYPES,
    CROPS,
    cropMonths,
    isGrain,
    type Field,
    shareLeft,
    sowable,
    stageText,
    deleteField,
    ownFields,
    Fields,
    FARMABLE_SLOPE,
    type FieldStats,
    polygonArea,
    renameField,
    selectField,
    setCrop,
    statsFor,
} from "./fields";
import { amountText, seedOf } from "./goods";
import { refillProblem } from "./fields/refill";
import { partProblem } from "./fields/supplies";
import { select, setTool } from "./build";
import { ownerName, plotAt } from "./countryside/land";
import { priceOfSample, soilKnown, unsampledUnder } from "./countryside/samples";
import { Dock } from "./dock";
import { confirmRemoval, removalAsked } from "./removal";
import { Structures } from "./structures";
import { haulProblem, waitingText } from "./haul";
import { attention, careProblem, plansText, runDry } from "./fields/automation";
import { balesOn, clearBales } from "./bales";
import { baleProblem, baleStatus, cancelBaling, startBaling } from "./fields/baling";
import { collectProblem, collectStatus, missingToCollect } from "./haul/bales";
import { cancelTilling, soilFactor, startTilling, suits, TILLAGE, TILLAGE_CATEGORIES, tillProblem, type TillStatus, tillStatus, missingToTill, usableTools } from "./fields/tillage";
import { cancelTreatment, canTreat, startTreatment, TREATMENT_KINDS, treating, TREATMENTS, treatmentNeed, treatProblem, type TreatStatus, treatStatus, untimely } from "./fields/treatment";
import { weedCover, weedLoss } from "./fields/weeds";
import { TILLAGE_GAIN } from "./vehicles";
import { assignRotation, rotationOf, Rotations } from "./fields/rotation";
import { inUse, rotationPicker, rotationRows, rotationsPage, rotationStatus } from "./ui-rotations";
import { FieldWorks } from "./fields/crew";
import { mowingStatus } from "./fields/mowing";
import { harvestJobs, type HarvestStatus, harvestProblem, harvestStatus, startHarvest } from "./fields/harvest";
import { Intake } from "./planning/intake";
import { grassKey, grassWork, mowText, swardRows } from "./ui-grass";
import { contractKey, contractRows } from "./ui-contracts";
import { sampleRow } from "./ui-overlays";
import { weatherKey, weatherRows } from "./ui-weather";
import { irrigationStatus } from "./fields/irrigation";
import { sprinkled } from "./fields/sprinkling";
import { irrigationKey, irrigationRows, irrigationText } from "./ui-water";
import { needsWater } from "./weather/moisture";
import { weatherLoss } from "./weather/loss";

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
    const button = element("button", { className: "button danger delete", title: `${title}${label === "Delete" ? " (Del)" : ""}. Nothing is paid back` }, label);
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
    const state = world.resource(Fields);
    const rotations = world.resource(Rotations);
    const dock = world.resource(Dock);
    const draw = element("button", { className: "button primary draw-field", title: "Draw a new field on the map (F)" }, "Draw field");
    draw.addEventListener("click", () => setTool(world, "field"));
    const hint = element("div", { className: "hint" }, "No fields yet. Draw one by clicking its corners on the map.");
    const list = element("div", { className: "list-rows field-list" });

    const ticked = new Set<number>();
    /** the rotation to give the ticked fields */
    let give: number | null = null;
    const tickAll = element("input", { type: "checkbox", className: "tick-all", title: "Tick every field" });
    tickAll.addEventListener("change", () => {
        ticked.clear();
        if (tickAll.checked) for (const { id } of ownFields(world)) ticked.add(id);
        tickAll.blur();
    });
    const count = element("span", { className: "tick-count" });
    const choice = element("span", { className: "assign-choice" });
    const assign = element("button", { className: "button primary assign" }, "Assign");
    assign.addEventListener("click", () => {
        if (give === null) return;
        assignRotation(world, ticked, give);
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

    const fieldLine = (field: Field, stamps: Stamp[]) => {
        const swatch = element("span", { className: "swatch" });
        swatch.style.background = hex(field.color);
        const tags = stamps.map(({ text, tone, title }) => {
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
        const rotation = rotationOf(world, field);
        const row = element(
            "button",
            { className: `field-row${field.id === state.selected ? " selected" : ""}` },
            swatch,
            element("span", { className: "field-name" }, field.name, ...(rotation ? [element("span", { className: "field-rotation" }, rotation.name)] : [])),
            element("span", { className: "field-tags" }, ...tags),
            element("span", { className: "field-size" }, formatArea(polygonArea(field.points))),
        );
        row.addEventListener("click", () => select(world, field.id === state.selected ? null : { kind: "field", id: field.id }));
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

            for (const id of ticked) if (!ownFields(world).some((f) => f.id === id)) ticked.delete(id);
            bar.hidden = ownFields(world).length === 0;
            tickAll.checked = ticked.size > 0 && ticked.size === ownFields(world).length;
            tickAll.indeterminate = ticked.size > 0 && ticked.size < ownFields(world).length;
            count.textContent = ticked.size ? `${ticked.size} ticked` : "Tick fields to give them a rotation";
            choice.hidden = assign.hidden = ticked.size === 0;
            const choices = rotations.list.map((r) => `${r.id}${r.name}`).join();
            if (choices !== choiceShown && !inUse(bar)) {
                choiceShown = choices;
                if (give === null || !(give === 0 || rotations.list.some((r) => r.id === give))) give = rotations.list[0]?.id ?? 0;
                choice.replaceChildren(rotationPicker(world, "assign-pick", give, (id) => (give = id)));
            }

            const tags = ownFields(world).map((field) => fieldTags(world, field));
            const key = `${state.version}:${rotations.version}:${[...ticked].join()}:${tags.flat().map((tag) => tag.text).join()}`;
            if (key === shown) return;
            shown = key;
            hint.hidden = ownFields(world).length > 0;
            const top = list.scrollTop;
            list.replaceChildren(...ownFields(world).map((field, i) => fieldLine(field, tags[i]!)));
            list.scrollTop = top;
        },
    };
}

/** A stamp on a field in the list: what it says, and whether something is due, at work, growing or idle. */
interface Stamp {
    text: string;
    tone: "due" | "busy" | "growing" | "idle";
    title?: string;
}

/** What keeps the bales on a field from being brought in, or null. */
function balesProblem(world: World, field: Field): string | null {
    const [bale] = balesOn(world, field.id);
    return bale ? collectProblem(world, bale.kind, bale.good) : null;
}

/** What the list says about a field: its crop, and whether there is something to do. */
function fieldTags(world: World, field: Field): Stamp[] {
    const now = today(world);
    const need = attention(world, field) ?? runDry(world, field);
    if (need) return [{ text: need.short, tone: "due", title: need.full }];
    if (sowStatus(world, field.id).state === "waiting") return [{ text: "Waiting to be sown", tone: "busy" }];
    const till = tillStatus(world, field.id);
    if (till.state === "waiting") return [{ text: "Waiting to be worked", tone: "busy" }];
    if (till.state !== "none" && till.state !== "returning") return [{ text: till.category === "seedbed" ? "Seedbed" : TILLAGE[till.category].doing, tone: "busy" }];
    const care = treatStatus(world, field.id);
    const caring: Stamp[] =
        care.state === "none" || care.state === "returning"
            ? []
            : [{ text: care.state === "waiting" ? `Waiting for a ${TREATMENTS[care.treatment].care.replace("-", " ")}` : { solid: "Spreading", liquid: "Spraying", herbicide: "Spraying", manure: "Spreading manure" }[care.treatment], tone: "busy" }];
    if (caring.length && (!field.crop || field.bareSince !== null)) return caring;
    const mow = mowingStatus(world, field.id).state;
    if (mow === "ordered") return [{ text: "Waiting to be mown", tone: "busy" }];
    if (mow !== "none" && mow !== "returning") return [{ text: "Mowing", tone: "busy" }];
    const bale = baleStatus(world, field.id).state;
    if (bale === "waiting") return [{ text: "Waiting to be baled", tone: "busy" }];
    if (bale !== "none" && bale !== "returning") return [{ text: "Baling", tone: "busy" }];
    const bales = collectStatus(world, field.id);
    if (bales.state !== "none") return [{ text: bales.state === "waiting" ? "Bales to bring in" : "Collecting bales", tone: bales.state === "waiting" && balesProblem(world, field) ? "due" : "busy" }];
    if (field.rotation && fieldBusy(world, field.id) === null) return [{ text: plansText(world, field), tone: "idle" }];
    if (field.soil === "unbroken" && fieldBusy(world, field.id) === null) return [{ text: "Plough", tone: "due" }];
    if (field.soil === "stubble" && fieldBusy(world, field.id) === null) return [{ text: "Work the soil", tone: "due" }];
    if (fieldBusy(world, field.id) === null) return CROPS.some((crop) => sowable(crop, now)) ? [{ text: "Sow now", tone: "due" }] : [{ text: "Bare", tone: "idle" }];
    if (!field.crop || !field.growth) return [];
    const grain: Stamp = { text: CROP_TYPES[field.crop].grain, tone: "growing" };
    if (beingSown(world, field.id)) return [grain, { text: "Sowing", tone: "busy" }];
    if (harvestStatus(world, field.id).state !== "none") return [grain, { text: "Harvest", tone: "busy" }];
    if (caring.length) return [grain, ...caring];
    const watering = irrigationStatus(world, field.id).state;
    if (watering !== "none" && watering !== "returning") return [grain, { text: watering === "waiting" ? "Waiting for a water tanker" : "Watering", tone: "busy" }];
    if (!field.rotation && canTreat(world, "herbicide") && weedCover(field.growth, now) > MANY_WEEDS && untimely(field, "herbicide", now) === null) return [grain, { text: "Weeds", tone: "due", title: "Spray them before they take more of the yield" }];
    if (!field.rotation && needsWater(world, field) && !sprinkled(world, field)) return [grain, { text: "Dry", tone: "due", title: "The crop loses yield until it gets water" }];
    return [grain, field.growth.sward && field.straw ? { text: "Hay to bale", tone: field.rotation ? "busy" : "due" } : now >= field.growth.ripe ? { text: stageText(field.growth, now), tone: field.rotation ? "busy" : "due" } : { text: "Growing", tone: "growing" }];
}

/** Share of the ground from which the list of fields warns of weeds. */
const MANY_WEEDS = 0.12;

const SOWING: Record<Exclude<SowStatus["state"], "none">, string> = {
    waiting: "Waiting for a free worker, tractor and seed drill…",
    fetching: "Tractor fetching the seed drill…",
    travelling: "Tractor driving to the field…",
    sowing: "Sowing…",
    returning: "Sown · tractor returning to its space",
};

function tillText({ state, progress, category }: Exclude<TillStatus, { state: "none" }>): string {
    const { tool, doing } = TILLAGE[category];
    switch (state) {
        case "waiting":
            return `Waiting for a free worker, tractor and ${tool}…`;
        case "fetching":
            return `Tractor fetching the ${tool}…`;
        case "travelling":
            return "Tractor driving to the field…";
        case "working":
            return `${category === "seedbed" ? "Preparing the seedbed" : doing}… ${Math.floor(progress * 100)}%`;
        case "returning":
            return "Soil worked · tractor returning to its space";
    }
}

function treatText({ state, progress, treatment }: Exclude<TreatStatus, { state: "none" }>): string {
    const { name } = TREATMENTS[treatment];
    const care = TREATMENTS[treatment].care.replace("-", " ");
    switch (state) {
        case "waiting":
            return `${name} waits for a free worker and ${care}…`;
        case "fetching":
            return `Tractor fetching the ${care}…`;
        case "travelling":
            return `${care.replace(/^./, (c) => c.toUpperCase())} on its way to the field…`;
        case "working":
            return `${{ solid: "Spreading fertilizer", liquid: "Spraying fertilizer", herbicide: "Spraying weeds", manure: "Spreading manure" }[treatment]}… ${Math.floor(progress * 100)}%`;
        case "returning":
            return `${treatment === "herbicide" ? "Sprayed" : "Fertilized"} · ${care} returning to its space`;
    }
}

/** What a field has been given, how weedy it is, and a button for each treatment there is a machine for. */
function careRows(world: World, field: Field): HTMLElement[] {
    const { id, crop, growth, fertilized } = field;
    const now = today(world);
    const stands = crop !== null && growth !== null && field.bareSince === null;
    const rows: HTMLElement[] = [];
    if (stands || fertilized) rows.push(row("Fertilizer", fertilized ? `${TREATMENTS[fertilized].name.split(" ")[0]} · +${pct(TREATMENTS[fertilized].gain)} yield` : "None", "A crop can be fertilized once"));
    if (stands) {
        const [cover, lost] = [weedCover(growth, now), weedLoss(growth, now)];
        const state = cover >= 0.005 ? `On ${pct(cover)} of the ground` : growth.sprayed !== null ? "Sprayed" : "None";
        rows.push(row("Weeds", `${state}${lost >= 0.005 ? ` · ${pct(lost)} of the yield lost` : ""}`, "The longer they stand, the more of the yield they take. Ploughing and growing something else each year keep them down"));
    }
    if (stands && field.note && !field.rotation) rows.push(element("div", { className: "field-hint harvest-hint" }, `${field.note}.`));
    const { state } = treatStatus(world, id);
    if (state === "waiting") {
        const cancel = element("button", { className: "button cancel-treatment", title: "Take the field out of the queue" }, "Cancel treatment");
        cancel.addEventListener("click", () => cancelTreatment(world, id));
        // One that a rotation ordered would only be ordered again.
        return [...rows, ...(field.rotation ? [] : [cancel])];
    }
    if (field.rotation || treating(world, id)) return rows;
    const sandbox = world.resource(Intake).sandbox;
    const fitting = TREATMENT_KINDS.filter((treatment) => {
        // On bare ground only granules and manure, which goes nowhere else; and nothing that was done already.
        if (treatment === "manure" && (stands || field.soil === "unbroken")) return false;
        if (treatment === "herbicide" ? !stands || growth.sprayed !== null : fertilized !== null || (treatment === "liquid" && !stands)) return false;
        return !stands || sandbox || now < growth.ripe;
    });
    const usable = fitting.filter((treatment) => sandbox || canTreat(world, treatment));
    for (const treatment of usable) {
        const { name, gain, good } = TREATMENTS[treatment];
        const problem = treatProblem(world, id, treatment);
        const need = treatmentNeed(world, id, treatment);
        const button = element(
            "button",
            { className: "button treat", disabled: problem !== null, title: problem ?? (treatment === "herbicide" ? "Weeds wither within days and stay away until the harvest" : "It adds to this harvest alone") },
            `${name}${gain ? ` · +${pct(gain)}` : ""}${need > 0 ? ` · ${amountText(good, need)}` : ""}`,
        );
        button.dataset.treatment = treatment;
        button.addEventListener("click", () => startTreatment(world, id, treatment));
        rows.push(button);
        if (problem) rows.push(element("div", { className: "field-hint muted" }, `${name}: ${problem.replace(/^./, (c) => c.toLowerCase())}.`));
        const part = problem ? null : partProblem(world, field, good, need);
        if (part) rows.push(element("div", { className: "field-hint muted" }, `${part}.`));
    }
    if (stands && fitting.length && !usable.length) rows.push(element("div", { className: "field-hint muted" }, "A spreader or sprayer from the shop fertilizes crops, and a sprayer clears weeds too."));
    return rows;
}

const BALING = {
    waiting: "Waiting for a free worker, tractor and baler…",
    fetching: "Tractor fetching the baler…",
    travelling: "Tractor driving to the field…",
    returning: "Baled · tractor returning to its space",
};

/** What is being done about a field's straw or hay, or its bales. */
function strawText(world: World, id: number): string {
    const mowing = mowingStatus(world, id);
    if (mowing.state !== "none" && mowing.state !== "returning") return mowText(mowing);
    const baling = baleStatus(world, id);
    if (baling.state === "working") return `Baling… ${Math.floor(baling.progress * 100)}%`;
    const bales = collectStatus(world, id);
    if (bales.state === "none") return baling.state !== "none" ? BALING[baling.state] : mowing.state === "none" ? "" : mowText(mowing);
    const count = `${bales.left} bale${bales.left === 1 ? "" : "s"}`;
    return { waiting: `${count} waiting for a free tractor and self-loading trailer…`, travelling: `${count} · trailer driving to the field…`, collecting: `Collecting bales… ${count} left` }[bales.state];
}

const WORKED = { plough: "Ploughed", cultivator: "Cultivated", "disc-harrow": "Harrowed" };

/** The state of a bare field's soil, and what it adds to the next crop. */
function soilText(field: Field): string {
    if (field.soil === "unbroken") return "Unploughed";
    if (field.soil === "stubble") return "Stubble";
    const gain = soilFactor(field) - 1;
    const worked = field.workedBy ? WORKED[field.workedBy] : "Tilled";
    return `${worked}${field.soil === "fine" ? ", seedbed" : ""}${gain > 0 ? ` · +${pct(gain)} yield` : ""}`;
}

/** Rows for a bare field's soil: how it is, and a button for each kind of tool there is that can work it now. */
function soilWorkRows(world: World, field: Field): HTMLElement[] {
    const rows = [row("Ground", soilText(field), "New ground has to be ploughed, and stubble worked, before anything is sown. A plough adds the most to the next crop, and a seedbed adds to that")];
    if (field.straw) {
        rows.push(row("Straw", `${tonnes(field.straw.kg)} in rows`, "It can be baled and sold. Working the soil turns it under"));
        if (!field.rotation) {
            const problem = baleProblem(world, field.id);
            const button = element("button", { className: "button bale", disabled: problem !== null, title: problem ?? "A tractor fetches the baler and presses the straw into bales" }, "Bale straw");
            button.addEventListener("click", () => startBaling(world, field.id));
            rows.push(button);
            const missing = problem ?? missingToCollect(world);
            if (missing) rows.push(element("div", { className: "field-hint muted" }, `${missing}.`));
        }
    }
    if (field.rotation) return rows;
    const usable = usableTools(world);
    const rough = field.soil === "stubble" || field.soil === "unbroken";
    const sandbox = world.resource(Intake).sandbox;
    for (const category of TILLAGE_CATEGORIES) {
        if (!suits(field, category) || !(usable[category] || sandbox)) continue;
        const problem = tillProblem(world, field.id, category);
        const { verb, tool } = TILLAGE[category];
        const button = element(
            "button",
            { className: `button till${rough ? " primary" : ""}`, disabled: problem !== null, title: problem ?? `A tractor fetches the ${tool} and works the field with it` },
            `${verb} · +${pct(TILLAGE_GAIN[category])}`,
        );
        button.addEventListener("click", () => startTilling(world, field.id, category));
        rows.push(button);
    }
    const missing = rough && !sandbox ? missingToTill(world, field) : null;
    if (missing) rows.push(element("div", { className: "field-hint harvest-hint" }, `${missing}.`));
    return rows;
}

/** What was last picked to sow, by field. */
const picked = new WeakMap<Field, Crop>();

/** The crop to sow: as picked, else the one that would give the most of those that can be sown now: on this soil once it is known, on good soil until then. */
function pick(world: World, field: Field): Crop {
    const known = soilKnown(world, field.points);
    const worth = (crop: Crop) => (sowable(crop, today(world)) ? 1e6 : 0) + (known ? expectedYield(world, field.id, crop) : CROP_TYPES[crop].yield) * CROP_TYPES[crop].price;
    return picked.get(field) ?? CROPS.reduce((best, crop) => (worth(crop) > worth(best) ? crop : best));
}

/** Rows for sowing a bare field: every crop with its months, yield and seed, and the button. */
function sowRows(world: World, field: Field, stats: FieldStats, again: () => void): HTMLElement[] {
    const now = today(world);
    const chosen = pick(world, field);
    const known = soilKnown(world, field.points);
    const rows = CROPS.map((crop) => {
        const { name, soil } = CROP_TYPES[crop];
        const suits = stats.suitability[soil] ?? 0;
        const [fit, label] = suits > 0.75 ? ["good", "Suits this soil"] : suits > 0.4 ? ["fair", "Fair on this soil"] : ["poor", "Poor on this soil"];
        const button = element(
            "button",
            { className: `crop-row${crop === chosen ? " active" : ""}${sowable(crop, now) ? "" : " off-season"}`, title: `Pick ${name.toLowerCase()}` },
            element("span", { className: "crop-name" }, name),
            element("span", { className: known ? `fit ${fit}` : "fit" }, known ? label : ""),
            element("span", { className: "crop-months" }, cropMonths(crop)),
            element("span", { className: "crop-yield" }, known ? perHectare(expectedYield(world, field.id, crop), crop) : ""),
        );
        button.addEventListener("click", () => {
            picked.set(field, crop);
            again();
        });
        return button;
    });
    const problem = sowProblem(world, field.id, chosen);
    const need = seedNeed(world, field.id);
    const part = problem ? null : partProblem(world, field, seedOf(chosen), need);
    const sow = element(
        "button",
        { className: "button primary sow", disabled: problem !== null, title: problem ?? "A tractor fetches the seed drill and sows the field" },
        `Sow ${CROP_TYPES[chosen].name.toLowerCase()}${need > 0 ? ` · ${amountText(seedOf(chosen), need)} of seed` : ""}`,
    );
    sow.addEventListener("click", () => startSowing(world, field.id, chosen));
    const crop = expectedYield(world, field.id, chosen) * stats.area * stats.farmable;
    return [
        ...(field.note ? [element("div", { className: "field-hint harvest-hint" }, `${field.note}.`)] : []),
        ...rows,
        sow,
        ...(problem ? [element("div", { className: "field-hint harvest-hint" }, `${problem}.`)] : []),
        ...(part ? [element("div", { className: "field-hint muted" }, `${part}.`)] : []),
        element("div", { className: "field-hint muted" }, known ? `About ${chosen === "grass" ? `${amountText("hay", Math.round(crop / 100) * 100)} of hay in each of up to three cuts a year` : liters(crop)}, worth ${formatMoney((crop / 1000) * CROP_TYPES[chosen].price)} at usual prices.` : "A soil sample tells which crop does best here."),
    ];
}

const liters = (v: number) => `${(Math.round(v / 100) * 100).toLocaleString("en")} L`;
/** "7,400 L/ha", or of grass what each cut gives. */
export const perHectare = (perMeter: number, crop: Crop) => `${(Math.round(perMeter * 100) * 100).toLocaleString("en")} ${crop === "grass" ? "kg/ha a cut" : "L/ha"}`;

/** Rows for a crop that is growing: how far it is, and what it will give. */
function growthRows(world: World, field: Field, stats: FieldStats): HTMLElement[] {
    const { crop, growth, id } = field;
    if (!crop || !growth) return [];
    if (growth.sward) return swardRows(world, field, stats);
    const now = today(world);
    const left = shareLeft(growth, now) * (1 - weedLoss(growth, now)) * (1 - weatherLoss(growth));
    const rows = [row("Growing", CROP_TYPES[crop].name)];
    if (harvestStatus(world, id).state !== "none") return rows;
    rows.push(row("Stage", stageText(growth, now)));
    if (Number.isFinite(growth.spoils))
        rows.push(row("Harvest", `${monthText(growth.ripe, now)} to ${monthText(growth.spoils - 0.5, now)}`, "Left standing longer, it gives less and less, and is lost after two months"));
    if (!soilKnown(world, field.points)) return [...rows, ...(left < 1 ? [row("Lost", pct(1 - left))] : [])];
    rows.push(row("Expected", `${liters(growth.yield * left * stats.area * stats.farmable)}${left < 1 ? ` · ${pct(1 - left)} lost` : ""}`));
    return rows;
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

/** Throw away the bales on a field, so it can be worked. */
function clearAway(world: World, id: number): void {
    clearBales(world, id);
    world.resource(Fields).version++;
}

/** What the machines on a field are doing. */
export function workText(world: World, id: number): string {
    const sowing = sowStatus(world, id);
    const till = tillStatus(world, id);
    const harvest = harvestStatus(world, id);
    let text = harvest.state === "none" ? "" : harvestText(world, id, harvest);
    if (sowing.state !== "none") text = `${SOWING[sowing.state]}${sowing.state === "sowing" ? ` ${Math.floor(sowing.progress * 100)}%` : ""}`;
    else if (till.state !== "none") text = tillText(till);
    else text = strawText(world, id) || text;
    const care = treatStatus(world, id);
    if (care.state !== "none" && (care.state !== "returning" || !text)) text = treatText(care);
    const watering = irrigationStatus(world, id);
    if (watering.state !== "none" && (watering.state !== "returning" || !text)) text = irrigationText(watering);
    for (const { machine, crew } of world.resource(FieldWorks)) {
        const count = crew(world, id).length;
        // "2 combines · driving to the field…"
        if (count > 1) text = `${count} ${machine.split(" ")[0]}s · ${text.replace(/^(Combine|Tractor) /, "")}`;
    }
    const field = world.resource(Fields).list.find((f) => f.id === id);
    const empty = refillProblem(world, id) ?? (field && runDry(world, field)?.full);
    return empty ? `${text}\n${empty}` : text;
}

/** What each combine that stands still on a field waits for. */
const waitingTexts = (world: World, id: number) =>
    harvestJobs(world, id)
        .filter((job) => !job.done && job.stage === "working" && job.vehicle.heldUp)
        .map((job) => waitingText(world, job.vehicle));

function harvestText(world: World, id: number, status: Exclude<HarvestStatus, { state: "none" }>): string {
    switch (status.state) {
        case "waiting":
            return waitingTexts(world, id).join("\n");
        case "fetching":
            return "Combine fetching its header…";
        case "travelling":
            return "Combine driving to the field…";
        case "harvesting":
            return [`Harvesting… ${Math.floor(status.progress * 100)}%`, ...waitingTexts(world, id)].join("\n");
        case "returning":
            return "Harvested · combine returning to its space";
        case "done":
            return "Harvested";
    }
}

/** For each kind of work being done on a field, a button that sends another machine, and why it can't if so. */
export function helpRows(world: World, id: number): HTMLElement[] {
    return world.resource(FieldWorks).flatMap((work) => {
        if (!work.crew(world, id).length) return [];
        const problem = work.helpProblem(world, id);
        const button = element(
            "button",
            { className: "button send-help", disabled: problem !== null, title: problem ?? "It takes over part of what is left of the field" },
            `Send another ${work.machine}`,
        );
        button.addEventListener("click", () => work.sendHelp(world, id));
        return [button, ...(problem ? [element("div", { className: "field-hint muted" }, `${problem}.`)] : [])];
    });
}

/** A neighbour's field: whose it is and what grows there, and the way to the land it is on. */
function neighbourRows(world: World, field: Field, stats: FieldStats): HTMLElement[] {
    const now = today(world);
    const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
    close.addEventListener("click", () => selectField(world, 0));
    const { growth, previous } = field;
    // On stubble nothing grows.
    const crop = field.bareSince === null ? field.crop : null;
    const land = plotAt(world, ...field.points[0]!);
    const show = element("button", { className: "button show-land", title: "The land this field is on, and what it is worth" }, "Show the land");
    show.addEventListener("click", () => select(world, land && { kind: "plot", id: land.id }));
    return [
        element("div", { className: "card-head" }, element("span", { className: "card-title" }, `${ownerName(world, field.owner)}’s field`), close),
        row("Growing", crop ? CROP_TYPES[crop].name : "Nothing now"),
        ...(crop && growth ? [row("Stage", stageText(growth, now))] : previous ? [row("Before", CROP_TYPES[previous].name)] : []),
        row("Area", formatArea(stats.area)),
        row("Soil", stats.soil?.texture ?? "None"),
        row("Fertility", `${stats.soil?.fertility ?? 0} / 100`),
        ...contractRows(world, field),
        ...(land ? [show] : []),
    ];
}

/** The card for the selected field: name, crop, size, terrain, soil, fertility, warnings. */
export function fieldCard(world: World): { node: HTMLElement; update(terrainVersion: number): void } {
    const state = world.resource(Fields);
    const node = element("div", { className: "field-card" });
    node.hidden = true;
    let shown = "";
    /** live harvest readout, updated every frame without rebuilding the card */
    /** id of the field on the card */
    let cardOf = 0;
    let harvestLine: { node: HTMLElement; id: number } | null = null;
    return {
        node,
        update(terrainVersion) {
            if (harvestLine) harvestLine.node.textContent = workText(world, harvestLine.id);
            // Barns change whether a combine is free to harvest.
            const field = state.list.find((f) => f.id === state.selected);
            // So do the months and the money.
            const tools = Object.keys(usableTools(world)).join();
            const waits = field && (field.rotation ? `${attention(world, field)?.full ?? plansText(world, field)}:${careProblem(world, field)}` : `${sowProblem(world, field.id, pick(world, field))}:${partProblem(world, field, seedOf(pick(world, field)), seedNeed(world, field.id))}`);
            const help = field && !field.rotation ? world.resource(FieldWorks).map((work) => (work.crew(world, field.id).length ? work.helpProblem(world, field.id) : "")).join() : "";
            const care = field && !field.owner ? TREATMENT_KINDS.map((kind) => `${canTreat(world, kind)}${treatProblem(world, field.id, kind)}${partProblem(world, field, TREATMENTS[kind].good, treatmentNeed(world, field.id, kind))}`).join() : "";
            const lab = field ? unsampledUnder(world, field.points).map((plot) => [plot.sampledAt === undefined ? "" : Math.ceil((plot.sampledAt - today(world)) * DAYS_PER_MONTH), canAfford(world, priceOfSample(plot).cost)]).join() : "";
            const straw = field ? `${baleStatus(world, field.id).state}:${balesOn(world, field.id).length > 0}:${balesProblem(world, field)}:${field.straw ? `${baleProblem(world, field.id)}:${missingToCollect(world)}` : ""}` : "";
            const problem = `${Math.floor(today(world))}:${field ? grassKey(world, field) : ""}:${straw}:${lab}:${waits}:${help}:${care}:${tools}:${world.resource(Rotations).version}:${field ? weatherKey(world, field) : ""}:${field && !field.owner ? irrigationKey(world, field) : ""}:${field ? contractKey(world, field) : ""}`;
            const key = `${state.selected}:${state.version}:${terrainVersion}:${world.resource(Structures).version}:${problem}`;
            // A list that is open, or a name being typed, stays as long as it is this field's.
            if (key === shown || (cardOf === state.selected && field && inUse(node))) return;
            shown = key;
            cardOf = state.selected;
            const stats = field ? statsFor(world, field.id) : null;
            node.hidden = !field || !stats;
            if (!field || !stats) return;
            if (field.owner) return void node.replaceChildren(...neighbourRows(world, field, stats));

            const name = element("input", { className: "control-input field-title", type: "text", value: field.name, maxLength: 40 });
            name.style.borderColor = hex(field.color);
            name.addEventListener("change", () => renameField(world, field.id, name.value));
            name.addEventListener("keydown", (event) => {
                if (event.key === "Enter") name.blur();
            });
            const remove = deleteButton(world, `field ${field.id}`, "Delete this field", () => deleteField(world, field.id));
            const close = element("button", { className: "button", title: "Close (Esc)" }, "×");
            close.addEventListener("click", () => selectField(world, 0));

            const unsampled = unsampledUnder(world, field.points);
            const known = unsampled.length === 0;
            const warnings = [...stats.warnings, ...(known ? stats.soilWarnings : [])];
            const fertility = stats.soil?.fertility ?? 0;
            const fertilityBar = bar([
                {
                    value: fertility,
                    color: fertility >= 60 ? "#5f7a34" : fertility >= 40 ? "#c08a24" : "#a63d2a",
                    label: "Fertility",
                },
            ]);

            const cropRows = (): HTMLElement[] => {
                harvestLine = null;
                const { id, crop, growth } = field;
                const bare = fieldBusy(world, id) === null;
                const sowing = sowStatus(world, id).state;
                const harvest = harvestStatus(world, id).state;
                const till = tillStatus(world, id).state;
                if (till !== "none" && till !== "returning") {
                    const line = element("div", { className: "harvest-status" }, workText(world, id));
                    harvestLine = { node: line, id };
                    const cancel = element("button", { className: "button cancel-tilling", title: "Take the field out of the queue" }, "Cancel");
                    cancel.addEventListener("click", () => cancelTilling(world, id));
                    // One that a rotation ordered would only be ordered again.
                    return [...rotationRows(world, field), line, ...(till === "waiting" && !field.rotation ? [cancel] : [])];
                }
                const care = treatStatus(world, id).state;
                if (treating(world, id) && !(crop && field.bareSince === null)) {
                    const line = element("div", { className: "harvest-status" }, workText(world, id));
                    harvestLine = { node: line, id };
                    return [...rotationRows(world, field), line];
                }
                const watering = irrigationStatus(world, id).state;
                const baling = baleStatus(world, id).state;
                const lying = balesOn(world, id).length > 0;
                if (lying || (baling !== "none" && baling !== "returning")) {
                    const line = element("div", { className: "harvest-status" }, workText(world, id));
                    harvestLine = { node: line, id };
                    const problem = balesProblem(world, field);
                    const cancel = element("button", { className: "button cancel-baling", title: "Take the field out of the queue" }, "Cancel");
                    cancel.addEventListener("click", () => cancelBaling(world, id));
                    return [
                        ...rotationRows(world, field),
                        line,
                        ...(problem ? [element("div", { className: "field-hint harvest-hint" }, `${problem}.`)] : []),
                        ...(baling === "waiting" && !field.rotation ? [cancel] : []),
                        ...(lying && (baling === "none" || baling === "returning") ? [deleteButton(world, `bales on field ${id}`, "Throw the bales on this field away", () => clearAway(world, id), "Clear bales")] : []),
                    ];
                }
                const mowing = mowingStatus(world, id).state;
                const rows = [...rotationRows(world, field), ...(bare && harvest !== "returning" ? [] : growthRows(world, field, stats))];
                if (sowing !== "none" || till !== "none" || harvest !== "none" || baling !== "none" || mowing !== "none" || care !== "none" || watering !== "none") {
                    const line = element("div", { className: "harvest-status" }, workText(world, id));
                    if (sowing !== "none" || till !== "none" || baling !== "none" || mowing !== "none" || care !== "none" || watering !== "none" || harvest !== "done") harvestLine = { node: line, id };
                    rows.push(line);
                    const hold = crop && isGrain(crop) && harvest !== "none" && harvest !== "done" ? haulProblem(world, crop) : null;
                    if (hold) rows.push(element("div", { className: "field-hint muted" }, `${hold}.`));
                }
                if (bare) rows.push(...soilWorkRows(world, field));
                if (bare ? field.soil === "worked" || field.soil === "fine" : !beingSown(world, id) && harvest === "none" && (mowing === "none" || mowing === "returning")) rows.push(...careRows(world, field), ...irrigationRows(world, field));
                if (field.rotation) {
                    rows.push(...rotationStatus(world, field, bare));
                    if (bare || sowing === "waiting") return rows;
                } else if (sowing === "waiting") {
                    const cancel = element("button", { className: "button cancel-sowing", title: "Take the field out of the queue and get the seed's price back" }, "Cancel sowing");
                    cancel.addEventListener("click", () => cancelSowing(world, id));
                    return [...rows, cancel];
                }
                if (!field.rotation) rows.push(...helpRows(world, id));
                if (bare) return [...rows, ...sowRows(world, field, stats, () => state.version++)];
                if (growth?.sward) return beingSown(world, id) ? rows : [...rows, ...grassWork(world, field)];
                if (!field.rotation && harvest === "none" && !beingSown(world, id) && growth && growth.ripe <= today(world)) {
                    const problem = harvestProblem(world, id);
                    const button = element(
                        "button",
                        { className: "button primary harvest", disabled: problem !== null, title: problem ?? "" },
                        "Harvest with combine",
                    );
                    button.addEventListener("click", () => startHarvest(world, id));
                    rows.push(button);
                    if (problem) rows.push(element("div", { className: "field-hint harvest-hint" }, `${problem}.`));
                }
                rows.push(deleteButton(world, `crop on field ${id}`, "Clear the crop off this field", () => setCrop(world, id, null), "Plough under"));
                return rows;
            };

            node.replaceChildren(
                element("div", { className: "card-head" }, name, remove, close),
                element("div", { className: "card-section" }, "Crop"),
                ...cropRows(),
                ...weatherRows(world, field),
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
                ...(known
                    ? [
                          ...soilRows(stats),
                          element("div", { className: "card-section" }, "Fertility"),
                          element("div", { className: "fertility" }, fertilityBar, element("span", {}, `${fertility} / 100`)),
                      ]
                    : unsampled.flatMap((plot) => sampleRow(world, plot))),
                ...(warnings.length
                    ? [
                          element(
                              "ul",
                              { className: "warnings" },
                              ...warnings.map((warning) => element("li", {}, warning)),
                          ),
                      ]
                    : []),
            );
        },
    };
}
