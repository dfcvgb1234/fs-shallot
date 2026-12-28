import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { confirmRemoval } from "../removal";
import { pick, picked } from "../selection";
import { addRoadPoint, deleteRoad, finishRoad, Roads, RoadsPlugin, undoRoadPoint } from ".";

/** Seconds between two clicks that make a double-click. */
const DOUBLE_CLICK = 0.35;

/** A left click while drawing a road: add a point; a double-click finishes the road. */
export function roadClick(world: World, x: number, z: number): void {
    const state = world.resource(Roads);
    const now = world.time.realElapsed;
    const last = state.lastClick;
    const isDouble = now - last.time < DOUBLE_CLICK && Math.hypot(x - last.x, z - last.z) < 3;
    state.lastClick = { time: now, x, z };
    // A double-click where a curve would bend ends the road there, straight.
    if (isDouble && state.bend && !addRoadPoint(world, x, z, "straight")) return;
    if (isDouble && state.draft.length >= 2) {
        finishRoad(world);
        return;
    }
    addRoadPoint(world, x, z);
}

export const RoadsInputPlugin: Plugin = {
    name: "RoadsInput",
    dependencies: [RoadsPlugin],
    systems: [
        {
            name: "Roads/Input",
            update(world) {
                const state = world.resource(Roads);
                const { keys } = world.resource(Devices);
                const selected = picked(world, "road");
                if (state.drafting) {
                    if (keys.pressed.has("Backspace")) undoRoadPoint(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishRoad(world);
                } else if (selected && keys.pressed.has("Delete") && !state.graph.roads.get(selected)?.public) {
                    if (confirmRemoval(world, `road ${selected}`)) deleteRoad(world, selected);
                } else if (selected && keys.pressed.has("Escape")) pick(world, null);
            },
        },
    ],
};
