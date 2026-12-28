import type { World } from "@dylanebert/shallot";
import { build } from "../drawing";
import type { Point2 } from "../fields/geometry";
import type { Vec3 } from "../picking";
import { barrierProblem, planGate, stretchProblem } from "../protocol/fits";
import { barrierLength } from ".";
import { type BarrierType, segmentLength } from "./pieces";

/** The hedge or fence being drawn, and the gate being placed. */
export const BarrierDraft = {
    create: () => ({
        /** its type, or null when none is drawn */
        drawing: null as BarrierType | null,
        draft: [] as Point2[],
        /** where the next point, or the gate, would go */
        cursor: null as Vec3 | null,
        /** whether gates are being placed */
        gating: false,
        message: "",
        lastClick: { time: -1, x: 0, z: 0 },
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

/** Say why something was refused, or "" to take that back. */
function tell(world: World, message: string): void {
    const state = world.resource(BarrierDraft);
    state.message = message;
    state.version++;
}

/** Draw barriers of a type; switching type keeps the points placed so far. */
export function startBarrier(world: World, type: BarrierType): void {
    const state = world.resource(BarrierDraft);
    if (!state.drawing) state.draft = [];
    state.drawing = type;
    tell(world, "");
}

export function cancelBarrier(world: World): void {
    world.resource(BarrierDraft).drawing = null;
    clearBarrierDraft(world);
}

/** Drop the points drawn so far, keeping the tool. */
export function clearBarrierDraft(world: World): void {
    world.resource(BarrierDraft).draft = [];
    tell(world, "");
}

/** Start or stop placing gates. */
export function setGating(world: World, on: boolean): void {
    const state = world.resource(BarrierDraft);
    if (state.gating === on) return;
    state.gating = on;
    tell(world, "");
}

/** Add a point to the line being drawn. */
export function addBarrierPoint(world: World, x: number, z: number): boolean {
    const state = world.resource(BarrierDraft);
    if (!state.drawing) return false;
    const last = state.draft.at(-1);
    if (last && segmentLength(last, [x, z]) < 0.3) return false;
    const problem = stretchProblem(world, last ? [last, [x, z]] : [[x, z]]);
    if (!problem) state.draft.push([x, z]);
    tell(world, problem);
    return !problem;
}

export function undoBarrierPoint(world: World): void {
    const state = world.resource(BarrierDraft);
    if (!state.drawing || state.draft.length === 0) return;
    state.draft.pop();
    tell(world, "");
}

/** Build the drawn line, or plan it. Resolves to why it can't be, or "". The tool stays in hand. */
export async function finishBarrier(world: World): Promise<string> {
    const state = world.resource(BarrierDraft);
    const { drawing, draft } = state;
    if (!drawing) return "";
    const problem = barrierProblem(world, drawing, draft);
    if (problem) {
        tell(world, problem);
        return problem;
    }
    clearBarrierDraft(world);
    return build(world, { kind: "barrier", type: drawing, points: draft });
}

/** Hang a gate in the hedge or fence at a ground point. Resolves to why it can't be, or "". */
export async function placeGate(world: World, x: number, z: number, slack = 0.5): Promise<string> {
    const plan = planGate(world, x, z, slack);
    tell(world, typeof plan === "string" ? plan : "");
    return typeof plan === "string" ? plan : build(world, { kind: "gate", at: [x, z], slack });
}

/** Length of the line being drawn, through the cursor, for the live readout. */
export function barrierDraftLength(world: World): number {
    const { draft, cursor } = world.resource(BarrierDraft);
    return barrierLength(cursor && draft.length > 0 ? [...draft, [cursor[0], cursor[2]]] : draft);
}
