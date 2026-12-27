import type { World } from "@dylanebert/shallot";
import { type Calendar, nextMonth, today } from "../economy/clock";
import { type Crop, CROP_TYPES, seasonEnd, sowable, sowing, sowWindows } from "./crop-types";
import { type Field, Fields } from ".";

/** Crop rotations: what fields grow in turn. Many fields can share one. ./automation has them carried out. */

/** One turn of a rotation: a crop, or a year of rest. */
export type Step = Crop | "fallow";

export interface Rotation {
    id: number;
    name: string;
    steps: Step[];
    /** whether its crops are fertilized and sprayed against weeds, once there is a machine for it */
    fertilize: boolean;
    herbicide: boolean;
    /** whether its crops are watered when they are dry, once there is a water tanker */
    irrigate: boolean;
    /** whether the straw is baled and brought in before the soil is worked; hay always is */
    bale: boolean;
}

/** Share of its yield a crop loses when it follows itself. */
export const REPEAT_LOSS = 0.15;
/** Share of its yield a crop gains on rested ground. */
export const FALLOW_GAIN = 0.25;
/** Months a field lies bare before it is rested: from one harvest to the same month's sowing a year on. */
export const FALLOW_MONTHS = 11;
export const MAX_STEPS = 8;

export const Rotations = {
    create: () => ({
        list: [
            { id: 1, name: "Wheat, maize, barley", steps: ["wheat", "maize", "barley"], fertilize: true, herbicide: true, irrigate: false, bale: false },
            { id: 2, name: "Barley, rye", steps: ["barley", "rye"], fertilize: true, herbicide: true, irrigate: false, bale: false },
        ] as Rotation[],
        nextId: 3,
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

const isCrop = (step: Step): step is Crop => step !== "fallow";

/** The first date at or after `from` a crop may be sown. */
export function sowFrom(crop: Crop, from: Calendar): Calendar {
    return sowable(crop, from) ? from : Math.min(...sowWindows(crop).map(([first]) => nextMonth(from, first)));
}

/** When the sowing months that a date is in, or that come next after it, are over. */
export const sowEnd = (crop: Crop, now: Calendar): Calendar => Math.min(...sowWindows(crop).map(([, last]) => nextMonth(Math.floor(now) + 1, last + 1)));

/** The step whose crop can be sown soonest: where a bare field begins. */
export function firstStep(steps: readonly Step[], now: Calendar): number {
    let best = 0;
    let soonest = Infinity;
    for (const [i, step] of steps.entries()) {
        if (!isCrop(step) || sowFrom(step, now) >= soonest) continue;
        soonest = sowFrom(step, now);
        best = i;
    }
    return best;
}

/** How many harvests a round of a rotation gives and the years it takes, when everything is done in time. */
export function cycle(steps: readonly Step[]): { harvests: number; years: number } {
    const crops = steps.filter(isCrop);
    if (!crops.length) return { harvests: 0, years: 0 };
    let now: Calendar = 0;
    let last = 0;
    let years = 0;
    // The first rounds only settle into the seasons.
    for (let round = 0; round < 4; round++) {
        let start: Calendar | null = null;
        for (const step of steps) {
            if (!isCrop(step)) {
                now += FALLOW_MONTHS;
                continue;
            }
            const sown = sowFrom(step, now);
            start ??= sown;
            // Grass is cut until its season is over.
            now = step === "grass" ? sowing(step, sown, 0).sward!.until : nextMonth(sown + 1, CROP_TYPES[step].harvest[0]);
        }
        years = Math.round((start! - last) / 12);
        last = start!;
    }
    return { harvests: crops.length, years };
}

/** What a step does to its crop's yield, by what comes before it in the rotation. */
export function stepEffect(steps: readonly Step[], i: number): "rested" | "repeat" | null {
    const step = steps[i]!;
    const before = steps[(i + steps.length - 1) % steps.length]!;
    // Grass after grass is the same grass.
    if (!isCrop(step) || (step === "grass" && before === step)) return null;
    return before === "fallow" ? "rested" : before === step ? "repeat" : null;
}

/** What a field's past does to a crop's yield. `bareSince` is null while something stands on it: `previous`. */
export function yieldFactor(previous: Crop | null, bareSince: Calendar | null, crop: Crop, now: Calendar): number {
    if (bareSince !== null && now - bareSince >= FALLOW_MONTHS) return 1 + FALLOW_GAIN;
    return previous === crop && crop !== "grass" ? 1 - REPEAT_LOSS : 1;
}

/** The rotation a field follows, or null when it is worked by hand. */
export function rotationOf(world: World, field: Field): Rotation | null {
    return world.resource(Rotations).list.find((r) => r.id === field.rotation) ?? null;
}

/** What a field that follows a rotation does next, or null when that has no crops in it. */
export function nextStep(world: World, field: Field): Step | null {
    const steps = rotationOf(world, field)?.steps;
    return steps?.some(isCrop) ? steps[field.step % steps.length]! : null;
}

/** Have a field go on with another step of its rotation. */
export function goToStep(world: World, field: Field, step: number): void {
    const steps = rotationOf(world, field)?.steps.length ?? 0;
    field.step = steps ? step % steps : 0;
    field.sowBy = null;
    field.notBefore = null;
    world.resource(Fields).version++;
}

/** Whether a crop still stands on a field, or is being sown. */
const standing = (field: Field) => field.crop !== null && field.bareSince === null;

/** Begin a field's rotation: after the crop standing on it, or with what can be sown soonest. Grass has the season that its next cut is in. */
function begin(world: World, field: Field): void {
    const steps = rotationOf(world, field)?.steps ?? [];
    const at = standing(field) ? steps.indexOf(field.crop!) : -1;
    const from = standing(field) ? Math.max(today(world), field.growth!.ripe) : today(world);
    if (standing(field) && field.growth!.sward) field.growth!.sward.until = seasonEnd(from);
    goToStep(world, field, at < 0 ? firstStep(steps, from) : at + 1);
}

/** Have fields follow a rotation, or none with 0. */
export function assignRotation(world: World, ids: Iterable<number>, rotation: number): void {
    const wanted = new Set(ids);
    for (const field of world.resource(Fields).list) {
        if (!wanted.has(field.id) || field.rotation === rotation) continue;
        field.rotation = rotation;
        begin(world, field);
    }
    world.resource(Rotations).version++;
}

export function createRotation(world: World, steps: Step[] = [], name = ""): Rotation {
    const state = world.resource(Rotations);
    const id = state.nextId++;
    const rotation = { id, name: name || `Rotation ${id}`, steps: [...steps], fertilize: true, herbicide: true, irrigate: false, bale: false };
    state.list.push(rotation);
    state.version++;
    return rotation;
}

export function renameRotation(world: World, id: number, name: string): void {
    const state = world.resource(Rotations);
    const rotation = state.list.find((r) => r.id === id);
    if (!rotation) return;
    rotation.name = name.trim() || `Rotation ${id}`;
    state.version++;
}

/** Have the crops of a rotation fertilized, sprayed against weeds or watered, or not. */
export function setCare(world: World, id: number, care: "fertilize" | "herbicide" | "irrigate", on: boolean): void {
    const state = world.resource(Rotations);
    const rotation = state.list.find((r) => r.id === id);
    if (!rotation) return;
    rotation[care] = on;
    state.version++;
}

/** Say whether the fields of a rotation have their straw baled. */
export function setBaling(world: World, id: number, bale: boolean): void {
    const state = world.resource(Rotations);
    const rotation = state.list.find((r) => r.id === id);
    if (!rotation) return;
    rotation.bale = bale;
    state.version++;
}

/** Delete a rotation. Its fields are worked by hand from then on. */
export function deleteRotation(world: World, id: number): void {
    const state = world.resource(Rotations);
    assignRotation(world, world.resource(Fields).list.filter((f) => f.rotation === id).map((f) => f.id), 0);
    state.list = state.list.filter((r) => r.id !== id);
    state.version++;
}

/** Change the steps, with `from` saying which old step each new one was (-1 for a new one), so that every field keeps its place. */
function change(world: World, id: number, steps: Step[], from: number[]): void {
    const state = world.resource(Rotations);
    const rotation = state.list.find((r) => r.id === id);
    if (!rotation) return;
    const old = rotation.steps;
    rotation.steps = steps;
    state.version++;
    for (const field of world.resource(Fields).list) {
        if (field.rotation !== id) continue;
        // One that had nothing to grow begins now.
        if (!old.some(isCrop)) {
            begin(world, field);
            continue;
        }
        const at = from.indexOf(field.step);
        // What it was at is gone: on to the step that took its place.
        if (at < 0) goToStep(world, field, field.step);
        else field.step = at;
    }
    world.resource(Fields).version++;
}

export function addStep(world: World, id: number, step: Step): void {
    const steps = world.resource(Rotations).list.find((r) => r.id === id)?.steps;
    if (!steps || steps.length >= MAX_STEPS) return;
    // A field growing what was the last step goes on with this one, rather than from the start.
    const last = world.resource(Fields).list.filter((f) => f.rotation === id && steps.length && f.step === 0 && standing(f) && f.crop === steps.at(-1));
    change(world, id, [...steps, step], [...steps.keys(), -1]);
    for (const field of last) goToStep(world, field, steps.length);
}

export function removeStep(world: World, id: number, i: number): void {
    const steps = world.resource(Rotations).list.find((r) => r.id === id)?.steps;
    if (!steps || !(i in steps)) return;
    const from = [...steps.keys()].filter((k) => k !== i);
    change(world, id, from.map((k) => steps[k]!), from);
}

/** Swap a step with the one before it. */
export function moveStepUp(world: World, id: number, i: number): void {
    const steps = world.resource(Rotations).list.find((r) => r.id === id)?.steps;
    if (!steps || i < 1 || i >= steps.length) return;
    const from = [...steps.keys()];
    [from[i - 1], from[i]] = [i, i - 1];
    change(world, id, from.map((k) => steps[k]!), from);
}
