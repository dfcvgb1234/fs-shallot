import type { World } from "@dylanebert/shallot";
import { build } from "../drawing";
import type { Point2 } from "../fields/geometry";
import { addOutlineCorner, outlineArea } from "../fields/outline";
import type { Vec3 } from "../picking";
import { areaProblem, landProblem } from "../protocol/fits";
import type { Surface } from "../terrain/ground";

/** The ground area being drawn. */
export const AreaDraft = {
    create: () => ({
        /** its surface, or null when none is drawn */
        drawing: null as Surface | null,
        draft: [] as Point2[],
        /** where the next corner would go, or null */
        cursor: null as Vec3 | null,
        message: "",
        lastClick: { time: -1, x: 0, y: 0 },
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

/** Draw areas of a surface; switching surface keeps the corners placed so far. */
export function startArea(world: World, surface: Surface): void {
    const state = world.resource(AreaDraft);
    if (!state.drawing) state.draft = [];
    state.drawing = surface;
    state.message = "";
    state.version++;
}

export function cancelArea(world: World): void {
    const state = world.resource(AreaDraft);
    Object.assign(state, { drawing: null, draft: [], message: "" });
    state.version++;
}

export function addAreaCorner(world: World, x: number, z: number): boolean {
    const state = world.resource(AreaDraft);
    if (!state.drawing) return false;
    const problem = landProblem(world, [...state.draft.slice(-1), [x, z]]);
    const added = !problem && addOutlineCorner(state, x, z);
    if (problem) state.message = problem;
    state.version++;
    return added;
}

export function undoAreaCorner(world: World): void {
    const state = world.resource(AreaDraft);
    if (!state.drawing || state.draft.length === 0) return;
    state.draft.pop();
    state.message = "";
    state.version++;
}

/** Close the outline into an area, or into one that is planned. Resolves to why it can't be, or "": the tool then stays in hand. */
export async function finishArea(world: World): Promise<string> {
    const state = world.resource(AreaDraft);
    const { drawing: surface, draft } = state;
    if (!surface) return "";
    const problem = areaProblem(world, draft);
    if (problem) {
        state.message = problem;
        state.version++;
        return problem;
    }
    cancelArea(world);
    return build(world, { kind: "area", surface, points: draft }, "area");
}

/** Size of the outline being drawn, for the live readout, in m². */
export function draftSurface(world: World): number {
    const { draft, cursor } = world.resource(AreaDraft);
    return outlineArea(draft, cursor);
}
