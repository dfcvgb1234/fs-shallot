import type { World } from "@dylanebert/shallot";
import { build } from "../drawing";
import type { Vec3 } from "../picking";
import { fieldProblem, landProblem } from "../protocol/fits";
import type { Point2 } from "./geometry";
import { addOutlineCorner, outlineArea } from "./outline";

/** The field being drawn. */
export const FieldDraft = {
    create: () => ({
        drawing: false,
        /** corners placed so far */
        draft: [] as Point2[],
        /** terrain point under the cursor, drawing or not, or null */
        cursor: null as Vec3 | null,
        /** why the last attempt to close it was refused; cleared on the next change */
        message: "",
        lastClick: { time: -1, x: 0, y: 0 },
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

function begin(world: World, drawing: boolean): void {
    const state = world.resource(FieldDraft);
    Object.assign(state, { drawing, draft: [], message: "" });
    state.version++;
}

export const startDrawing = (world: World): void => begin(world, true);
export const cancelDrawing = (world: World): void => begin(world, false);

/** Add a corner while drawing. Refuses one that would make the outline cross itself, or off the player's land. */
export function addCorner(world: World, x: number, z: number): boolean {
    const state = world.resource(FieldDraft);
    if (!state.drawing) return false;
    const problem = landProblem(world, [...state.draft.slice(-1), [x, z]]);
    const added = !problem && addOutlineCorner(state, x, z);
    if (problem) state.message = problem;
    state.version++;
    return added;
}

export function undoCorner(world: World): void {
    const state = world.resource(FieldDraft);
    if (!state.drawing || state.draft.length === 0) return;
    state.draft.pop();
    state.message = "";
    state.version++;
}

/** Close the outline into a field, or into one that is planned. Resolves to why it can't be, or "": the tool then stays in hand. */
export async function finishField(world: World): Promise<string> {
    const state = world.resource(FieldDraft);
    if (!state.drawing) return "";
    const { draft } = state;
    const problem = fieldProblem(world, draft);
    if (problem) {
        state.message = problem;
        state.version++;
        return problem;
    }
    cancelDrawing(world);
    return build(world, { kind: "field", points: draft }, "field");
}

/** Area of the draft outline closed through the cursor, for the live readout. */
export function draftArea(world: World): number {
    const { draft, cursor } = world.resource(FieldDraft);
    return outlineArea(draft, cursor);
}
