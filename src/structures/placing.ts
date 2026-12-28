import type { World } from "@dylanebert/shallot";
import { build } from "../drawing";
import type { Point2 } from "../fields/geometry";
import { besideSpace, placementProblem } from "../protocol/fits";
import { makeStructure, ParkingSpace, type Structure, type StructureKind } from ".";

/** Radians a press of R turns the structure being placed. */
export const ROTATE_STEP = Math.PI / 12;

/** The building being placed. */
export const Placing = {
    create: () => ({
        /** drawn as a ghost under the cursor, or null */
        ghost: null as Structure | null,
        /** heading the next structure is placed at */
        heading: 0,
        /** radians the wheel has still to turn the ghost, eased into `heading` */
        turning: 0,
        /** why the ghost can't be placed where it is, or "" */
        problem: "",
        /** bumped on any change the UI should show */
        version: 0,
    }),
};

/** Start placing a structure: a ghost follows the cursor until a click places it. */
export function startPlacing(world: World, kind: StructureKind): void {
    cancelPlacing(world);
    const state = world.resource(Placing);
    const ghost = makeStructure(kind);
    Object.assign(ghost, { ghost: { valid: true }, heading: state.heading, position: [0, -1e4] });
    ghost.settle(world);
    state.ghost = ghost;
    state.version++;
}

export function cancelPlacing(world: World): void {
    const state = world.resource(Placing);
    if (!state.ghost) return;
    Object.assign(state, { ghost: null, turning: 0, problem: "" });
    state.version++;
}

/** Move the ghost to a ground point and check it. A parking space joins the row it is next to. */
export function moveGhost(world: World, at: Point2 | null): void {
    const state = world.resource(Placing);
    const { ghost } = state;
    if (!ghost) return;
    const row = at && ghost instanceof ParkingSpace ? besideSpace(world, ghost, at) : null;
    ghost.heading = row?.heading ?? state.heading;
    ghost.position = row?.position ?? at ?? [0, -1e4];
    const problem = at ? (placementProblem(world, ghost) ?? "") : "Point at the ground";
    ghost.ghost!.valid = problem === "";
    ghost.settle(world);
    if (problem === state.problem) return;
    state.problem = problem;
    state.version++;
}

/** Build the ghost where it stands, or plan it. Placing ends, unless it can't be there (see `problem`). Resolves to why it can't be, or "". */
export async function placeStructure(world: World): Promise<string> {
    const state = world.resource(Placing);
    const { ghost } = state;
    if (!ghost) return "";
    const problem = placementProblem(world, ghost);
    if (problem) {
        state.problem = problem;
        state.version++;
        return problem;
    }
    const { kind, position, heading } = ghost;
    cancelPlacing(world);
    return build(world, { kind: "structure", structure: kind, position, heading }, "structure");
}

export function rotatePlacing(world: World, steps = 1): void {
    const state = world.resource(Placing);
    state.heading = (state.heading + steps * ROTATE_STEP) % (Math.PI * 2);
    if (state.ghost) moveGhost(world, state.ghost.position[1] < -1e3 ? null : state.ghost.position);
}
