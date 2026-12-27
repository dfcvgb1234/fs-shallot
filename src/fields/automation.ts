import type { Plugin, World } from "@dylanebert/shallot";
import { type Calendar, Clock, monthText, today } from "../economy/clock";
import { haulProblem } from "../haul";
import { distance } from "../hitching";
import { type Crop, CROP_TYPES, type Field, Fields, sowable } from ".";
import { crewTimeLeft, FieldWorks } from "./crew";
import { center } from "./geometry";
import { freeCombines, HarvestPlugin, harvestProblem, harvestStatus, missingToHarvest, startHarvest } from "./harvest";
import { FALLOW_MONTHS, goToStep, nextStep, rotationOf, sowEnd, sowFrom } from "./rotation";
import { cancelSowing, fieldBusy, missingToSow, Sowing, SowingPlugin, sowProblem, startSowing } from "./sowing";

/** Fields that follow a rotation are sown when its next crop's months come, and harvested as soon as they are ripe. */

/** Seconds of game time between looks at the fields. */
const EVERY = 5;
/** Seconds sooner that help must have a machine done with its part of a field to be sent. */
const WORTH_HELPING = 60;

export const Automation = { create: () => ({ next: 0 }) };

const nameOf = (crop: Crop) => CROP_TYPES[crop].name;

/** The date a bare field is to be sown at next: today, or when it is done waiting. */
const waitsUntil = (field: Field, now: Calendar) => Math.max(now, field.notBefore ?? 0);

/** Take a field's rotation on: past a rest that is over or a season that was missed, or have it sown. */
function advance(world: World, field: Field): void {
    const now = today(world);
    const step = nextStep(world, field);
    const order = world.resource(Sowing).waiting.find((o) => o.field === field.id);
    if (order) {
        // The rotation was changed after it was ordered.
        if (step !== null && order.crop !== step) cancelSowing(world, field.id);
        else return;
    }
    if (step === null || fieldBusy(world, field.id) !== null) return;
    if (step === "fallow") {
        if (now - (field.bareSince ?? now) >= FALLOW_MONTHS) goToStep(world, field, field.step + 1);
        return;
    }
    field.sowBy ??= sowEnd(step, waitsUntil(field, now));
    if (now >= field.sowBy) {
        field.note ||= `${nameOf(step)} wasn't sown in time, so it was left out this time`;
        goToStep(world, field, field.step + 1);
        return;
    }
    // Its season counts in the sandbox too, or a field would be sown and cut without end.
    if (waitsUntil(field, now) > now || !sowable(step, now)) return;
    if (sowProblem(world, field.id, step) === null) startSowing(world, field.id, step);
}

/** Send the free combines out: to what spoils first, and of that to what is nearest to one. */
function harvestRipe(world: World): void {
    const now = today(world);
    let combines = freeCombines(world);
    if (!combines.length) return;
    let ripe = world
        .resource(Fields)
        .list.filter((f) => f.rotation && f.growth && f.growth.ripe <= now && harvestProblem(world, f.id) === null)
        .map((field) => ({ field, middle: center(field.points), spoils: field.growth!.spoils }));
    while (ripe.length && combines.length) {
        const far = ({ middle }: (typeof ripe)[number]) => Math.min(...combines.map((c) => distance(c.position, middle)));
        const soonest = Math.min(...ripe.map((r) => r.spoils));
        const best = ripe.filter((r) => r.spoils === soonest).reduce((a, b) => (far(b) < far(a) ? b : a));
        startHarvest(world, best.field.id);
        ripe = ripe.filter((r) => r !== best);
        combines = freeCombines(world);
    }
}

/** Send machines that no field waits for to help on fields that are being worked, where most is left to do first. */
function helpOut(world: World): void {
    const fields = world.resource(Fields).list.filter((f) => f.rotation);
    for (const work of world.resource(FieldWorks)) {
        while (work.spare(world)) {
            const busy = fields
                .map(({ id }) => ({ id, left: crewTimeLeft(work.crew(world, id)) }))
                .filter(({ left }) => left > WORTH_HELPING)
                .sort((a, b) => b.left - a.left);
            if (!busy.some(({ id }) => work.sendHelp(world, id, WORTH_HELPING))) break;
        }
    }
}

/** Look after every field that follows a rotation. */
export function runRotations(world: World): void {
    for (const field of world.resource(Fields).list) if (field.rotation) advance(world, field);
    harvestRipe(world);
    helpOut(world);
}

/** Have a field go on with another step, taking back an order for what was next. */
export function chooseStep(world: World, field: Field, step: number): void {
    cancelSowing(world, field.id);
    goToStep(world, field, step);
}

/** Leave out the crop that is next this time. */
export function skipStep(world: World, field: Field): void {
    const skipped = nextStep(world, field);
    chooseStep(world, field, field.step + 1);
    // When the same comes next it is for the season after.
    if (skipped && skipped !== "fallow" && nextStep(world, field) === skipped) field.notBefore = sowEnd(skipped, today(world));
}

/** When the next step's crop is sown at the earliest, given what stands on the field. */
export function nextSowing(world: World, field: Field): Calendar | null {
    const step = nextStep(world, field);
    if (step === null || step === "fallow") return null;
    const free = fieldBusy(world, field.id) !== null && field.growth ? field.growth.ripe : 0;
    return sowFrom(step, Math.max(waitsUntil(field, today(world)), free));
}

/** What a field needs from the player to go on: in two or three words, and in full. Null when it runs by itself. */
export function attention(world: World, field: Field): { short: string; full: string } | null {
    if (!rotationOf(world, field)) return null;
    const now = today(world);
    const step = nextStep(world, field);
    if (step === null) return { short: "Empty rotation", full: "Its rotation has no crops in it" };
    const harvest = harvestStatus(world, field.id).state;
    const cutting = harvest !== "none" && harvest !== "done" && harvest !== "returning";
    if (field.crop && (cutting || (harvest === "none" && field.growth!.ripe <= now))) {
        const problem = cutting ? null : harvestProblem(world, field.id);
        const missing = missingToHarvest(world);
        if (problem && missing) return { short: `No ${missing}`, full: problem };
        const haul = haulProblem(world, field.crop);
        return haul === null ? null : { short: `Can't store ${CROP_TYPES[field.crop].grain}`, full: haul };
    }
    if (step === "fallow" || fieldBusy(world, field.id) !== null || waitsUntil(field, now) > now || !sowable(step, now)) return null;
    const problem = sowProblem(world, field.id, step);
    if (problem === null) return null;
    const missing = missingToSow(world);
    return { short: missing ? `No ${missing}` : "Can't afford seed", full: problem };
}

/** What a bare field that follows a rotation waits for: "Oats in March". */
export function plansText(world: World, field: Field): string {
    const now = today(world);
    const step = nextStep(world, field);
    if (step === null) return "";
    if (step === "fallow") return `Resting until ${monthText((field.bareSince ?? now) + FALLOW_MONTHS, now)}`;
    const at = nextSowing(world, field)!;
    return at <= now ? `${nameOf(step)} now` : `${nameOf(step)} in ${monthText(at, now)}`;
}

export const RotationPlugin: Plugin = {
    name: "Rotation",
    dependencies: [HarvestPlugin, SowingPlugin],
    systems: [
        {
            name: "Rotation/Run",
            update(world) {
                const state = world.resource(Automation);
                const { elapsed } = world.resource(Clock);
                if (elapsed < state.next) return;
                state.next = elapsed + EVERY;
                runRotations(world);
            },
        },
    ],
};
