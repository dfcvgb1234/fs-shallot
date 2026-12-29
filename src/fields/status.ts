import type { World } from "@dylanebert/shallot";
import { balesOn } from "../bales";
import { today } from "../economy/clock";
import { waitingText } from "../haul";
import { collectProblem, collectStatus } from "../haul/bales";
import { needsWater } from "../weather/moisture";
import { CROP_TYPES, CROPS, type Field, fieldById, sowable, stageText } from ".";
import { attention, plansText, runDry } from "./automation";
import { baleStatus } from "./baling";
import { FieldWorks } from "./crew";
import { harvestJobs, type HarvestStatus, harvestStatus } from "./harvest";
import { tripOf } from "./header-trip";
import { irrigationStatus, type WaterStatus } from "./irrigation";
import { mowingStatus, type MowStatus } from "./mowing";
import { refillProblem } from "./refill";
import { beingSown, fieldBusy, type SowStatus, sowStatus } from "./sowing";
import { sprinkled } from "./sprinkling";
import { TILLAGE, type TillStatus, tillStatus } from "./tillage";
import { canTreat, TREATMENTS, type TreatStatus, treatStatus, untimely } from "./treatment";
import { weedCover } from "./weeds";

/** What is said about a field: its stamps in the list, and what the machines on it are doing. */

/** A stamp on a field in the list: what it says, and whether something is due, at work, growing or idle. */
export interface Stamp {
    text: string;
    tone: "due" | "busy" | "growing" | "idle";
    title?: string;
}

/** What keeps the bales on a field from being brought in, or null. */
export function balesProblem(world: World, field: Field): string | null {
    const [bale] = balesOn(world, field.id);
    return bale ? collectProblem(world, bale.kind, bale.good) : null;
}

/** What the list says about a field: its crop, and whether there is something to do. */
export function stamps(world: World, field: Field): Stamp[] {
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

/** What the mowers sent to a field are doing. */
function mowText({ state, progress }: Exclude<MowStatus, { state: "none" }>): string {
    return {
        ordered: "Waiting for a free worker, tractor and mower, and a dry day…",
        fetching: "Tractor fetching the mower…",
        travelling: "Tractor driving to the field…",
        mowing: `Mowing… ${Math.floor(progress * 100)}%`,
        waiting: "Mower waiting for dry weather",
        returning: "Mown · tractor returning to its space",
    }[state];
}

/** What the water tanker for a field is doing. */
function irrigationText({ state, progress }: WaterStatus): string {
    switch (state) {
        case "none":
            return "";
        case "waiting":
            return "Waiting for a free worker, tractor and water tanker…";
        case "fetching":
            return "Tractor fetching the water tanker…";
        case "travelling":
            return "Water tanker on its way to the field…";
        case "working":
            return `Watering… ${Math.floor(progress * 100)}%`;
        case "returning":
            return "Watered · water tanker returning to its space";
    }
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
    const field = fieldById(world, id);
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
            return "Combine taking its header off the wagon…";
        case "travelling":
            return "Combine driving to the field…";
        case "harvesting":
            return [`Harvesting… ${Math.floor(status.progress * 100)}%`, ...waitingTexts(world, id)].join("\n");
        case "returning":
            return harvestJobs(world, id).some(({ done, vehicle }) => !done && (tripOf(world, vehicle)?.phase ?? "home") !== "home")
                ? "Harvested · combine putting its header on the wagon"
                : "Harvested · combine returning to its space";
        case "done":
            return "Harvested";
    }
}
