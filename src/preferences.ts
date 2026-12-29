import type { World } from "@dylanebert/shallot";

/** Choices of the player that are kept in the browser from one visit to the next. */

/** Whether a stored value makes sense. */
type Check = (value: unknown) => boolean;
export type Checks<T> = { [K in keyof T]-?: Check };

export const yesNo: Check = (value) => typeof value === "boolean";
export const within =
    (least: number, most: number): Check =>
    (value) =>
        typeof value === "number" && value >= least && value <= most;
export const oneOf =
    (values: readonly unknown[]): Check =>
    (value) =>
        values.includes(value);

/** The stored choices that make sense; the others stay as they are without. */
export function readChoices<T>(checks: Checks<T>, text: string | null): Partial<T> {
    let stored: unknown;
    try {
        stored = JSON.parse(text ?? "");
    } catch {
        return {};
    }
    if (typeof stored !== "object" || stored === null) return {};
    const choices: Partial<T> = {};
    for (const key of Object.keys(checks) as (keyof T & string)[]) {
        const value = (stored as Record<string, unknown>)[key];
        if (value !== undefined && checks[key](value)) choices[key] = value as T[typeof key];
    }
    return choices;
}

/** The browser's storage, or null where there is none or it is not allowed. */
function storage(): Storage | null {
    try {
        return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
        return null;
    }
}

/** Choices that are kept together. Both return them as text, to tell by whether they have changed. */
export interface Group {
    /** Take up what was stored. */
    load(world: World): string;
    /** Store them if they are no longer as in `last`. */
    keep(world: World, last: string): string;
}

export function group<T>({ storedAs, checks, now, apply }: { storedAs: string; checks: Checks<T>; now(world: World): T; apply(world: World, choices: Partial<T>): void }): Group {
    const text = (world: World) => JSON.stringify(now(world));
    return {
        load(world) {
            try {
                apply(world, readChoices(checks, storage()?.getItem(storedAs) ?? null));
            } catch {
                // Storage that can't be read holds no choices.
            }
            return text(world);
        },
        keep(world, last) {
            const current = text(world);
            if (current === last) return last;
            try {
                storage()?.setItem(storedAs, current);
            } catch {
                // Full or not allowed: the choices last for this visit.
            }
            return current;
        },
    };
}
