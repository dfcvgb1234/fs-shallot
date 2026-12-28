import type { World } from "@dylanebert/shallot";
import type { Point2 } from "../fields/geometry";
import type { BaleGood, BaleKind } from "./stack";

export * from "./stack";

/** A bale lying on a field. */
export interface Bale {
    kind: BaleKind;
    good: BaleGood;
    at: Point2;
    /** radians around the vertical that it lies along */
    heading: number;
}

/** The bales on the fields: each field's in the order they were dropped, by its id. */
export const Bales = { create: () => ({ onFields: new Map<number, Bale[]>(), version: 0 }) };

const NONE: readonly Bale[] = [];

/** The bales lying on a field. */
export const balesOn = (world: World, field: number): readonly Bale[] => world.resource(Bales).onFields.get(field) ?? NONE;

export function dropBale(world: World, field: number, bale: Bale): void {
    const state = world.resource(Bales);
    const list = state.onFields.get(field);
    if (list) list.push(bale);
    else state.onFields.set(field, [bale]);
    state.version++;
}

/** Take a bale off a field. */
export function takeBale(world: World, field: number, bale: Bale): void {
    const state = world.resource(Bales);
    const left = balesOn(world, field).filter((b) => b !== bale);
    if (left.length) state.onFields.set(field, left);
    else state.onFields.delete(field);
    state.version++;
}

/** Throw away all the bales on a field. */
export function clearBales(world: World, field: number): void {
    const state = world.resource(Bales);
    if (state.onFields.delete(field)) state.version++;
}
