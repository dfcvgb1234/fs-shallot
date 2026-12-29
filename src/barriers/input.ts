import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import type { Point2 } from "../fields/geometry";
import { DOUBLE_CLICK } from "../fields/outline";
import { send } from "../protocol";
import { corners as cornersNear, lineEnds } from "../protocol/fits";
import { confirmRemoval } from "../removal";
import { RtsCamera } from "../rts-camera";
import { pick, picked, pickedGate } from "../selection";
import { cornerOnLand, nearestCorner } from "../view/ground";
import { pressed } from "../shortcuts";
import { addBarrierPoint, BarrierDraft, finishBarrier, undoBarrierPoint } from "./draft";

/** Meters a fence is caught from: a little slack, more from high up, as fences are thin. */
export const barrierReach = (world: World): number => Math.max(0.5, world.resource(RtsCamera).shownDistance / 120);

/**
 * Where a point placed at (x, z) lands: on the start of the line, to close it, or on a nearby corner of a
 * field or an area or the end of another barrier.
 */
export function snapBarrierPoint(world: World, x: number, z: number): { at: Point2; snapped: boolean } {
    const { draft } = world.resource(BarrierDraft);
    const corners = [...cornersNear(world), ...lineEnds(world), ...(draft.length > 2 ? [draft[0]!] : [])];
    const corner = nearestCorner(world, x, z, corners);
    return corner ? { at: [corner[0], corner[1]], snapped: true } : { at: cornerOnLand(world, x, z), snapped: false };
}

/** A left click while drawing: add a point; a double-click, or a click on the start, finishes the line. */
export function barrierClick(world: World, x: number, z: number): void {
    const state = world.resource(BarrierDraft);
    const now = world.time.realElapsed;
    const last = state.lastClick;
    const reach = Math.max(0.5, world.resource(RtsCamera).shownDistance / 100);
    const isDouble = now - last.time < DOUBLE_CLICK && Math.hypot(x - last.x, z - last.z) < reach;
    state.lastClick = { time: now, x, z };
    if (isDouble && state.draft.length >= 2) {
        finishBarrier(world);
        return;
    }
    const { at } = snapBarrierPoint(world, x, z);
    const first = state.draft[0];
    addBarrierPoint(world, ...at);
    if (state.draft.length > 3 && first && at[0] === first[0] && at[1] === first[1]) finishBarrier(world);
}

export const BarriersInputPlugin: Plugin = {
    name: "BarriersInput",
    systems: [
        {
            name: "Barriers/Input",
            update(world) {
                const state = world.resource(BarrierDraft);
                const { keys } = world.resource(Devices);
                const [selected, gate] = [picked(world, "barrier"), pickedGate(world)];
                if (state.drawing) {
                    if (keys.pressed.has("Backspace")) undoBarrierPoint(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishBarrier(world);
                } else if (selected && pressed(world, "remove")) {
                    if (confirmRemoval(world, `barrier ${gate || selected}`)) send(world, gate ? { type: "removeGate", gate } : { type: "removeBarrier", barrier: selected });
                } else if (selected && keys.pressed.has("Escape")) pick(world, null);
            },
        },
    ],
};
