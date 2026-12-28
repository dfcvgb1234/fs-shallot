import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { Areas } from "../areas";
import { Fields } from "../fields";
import type { Point2 } from "../fields/geometry";
import { DOUBLE_CLICK } from "../fields/outline";
import { Intake } from "../planning/intake";
import { confirmRemoval } from "../removal";
import { RtsCamera } from "../rts-camera";
import { pick, picked, pickedGate } from "../selection";
import { addBarrierPoint, Barriers, BarriersPlugin, deleteBarrier, deleteGate, finishBarrier, undoBarrierPoint } from ".";
import { cornerOnLand, nearestCorner } from "../view/ground";

/** Meters a fence is caught from: a little slack, more from high up, as fences are thin. */
export const barrierReach = (world: World): number => Math.max(0.5, world.resource(RtsCamera).shownDistance / 120);

/**
 * Where a point placed at (x, z) lands: on the start of the line, to close it, or on a nearby corner of a
 * field or an area or the end of another barrier.
 */
export function snapBarrierPoint(world: World, x: number, z: number): { at: Point2; snapped: boolean } {
    const state = world.resource(Barriers);
    const corners: Point2[] = [
        ...world.resource(Fields).list,
        ...world.resource(Areas).list,
        ...world.resource(Intake).fields,
        ...world.resource(Intake).areas,
    ].flatMap((a) => a.points);
    for (const { points } of [...state.list, ...world.resource(Intake).barriers]) corners.push(points[0]!, points[points.length - 1]!);
    if (state.draft.length > 2) corners.push(state.draft[0]!);
    const corner = nearestCorner(world, x, z, corners);
    return corner ? { at: [corner[0], corner[1]], snapped: true } : { at: cornerOnLand(world, x, z), snapped: false };
}

/** A left click while drawing: add a point; a double-click, or a click on the start, finishes the line. */
export function barrierClick(world: World, x: number, z: number): void {
    const state = world.resource(Barriers);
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
    dependencies: [BarriersPlugin],
    systems: [
        {
            name: "Barriers/Input",
            update(world) {
                const state = world.resource(Barriers);
                const { keys } = world.resource(Devices);
                const [selected, gate] = [picked(world, "barrier"), pickedGate(world)];
                if (state.drawing) {
                    if (keys.pressed.has("Backspace")) undoBarrierPoint(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishBarrier(world);
                } else if (selected && keys.pressed.has("Delete")) {
                    if (confirmRemoval(world, `barrier ${gate || selected}`)) gate ? deleteGate(world, gate) : deleteBarrier(world, selected);
                } else if (selected && keys.pressed.has("Escape")) pick(world, null);
            },
        },
    ],
};
