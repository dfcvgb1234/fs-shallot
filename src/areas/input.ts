import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import type { Point2 } from "../fields/geometry";
import { send } from "../protocol";
import { corners } from "../protocol/fits";
import { confirmRemoval } from "../removal";
import { pick, picked } from "../selection";
import { cornerOnLand, nearestCorner, outlineClick, pickAt } from "../view/ground";
import { pressed } from "../shortcuts";
import { addAreaCorner, AreaDraft, cancelArea, finishArea, undoAreaCorner } from "./draft";

/** Where a corner placed at (x, z) lands: on a nearby corner of a field or another area. */
export function snapAreaCorner(world: World, x: number, z: number): Point2 {
    const snapped = nearestCorner(world, x, z, corners(world));
    return snapped ? [snapped[0], snapped[1]] : cornerOnLand(world, x, z);
}

/** Handle one left click at a canvas position while drawing: place a corner or close the outline. */
export function areaClick(world: World, x: number, y: number): void {
    const act = outlineClick(world, world.resource(AreaDraft), x, y);
    if (act === "close") finishArea(world);
    else if (act) addAreaCorner(world, ...snapAreaCorner(world, ...act));
}

export const AreasInputPlugin: Plugin = {
    name: "AreasInput",
    systems: [
        {
            name: "Areas/Input",
            update(world) {
                const state = world.resource(AreaDraft);
                const { keys, pointer } = world.resource(Devices);
                const selected = picked(world, "area");
                if (state.drawing) {
                    if (keys.pressed.has("Escape")) cancelArea(world);
                    if (keys.pressed.has("Backspace")) undoAreaCorner(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishArea(world);
                } else if (selected && pressed(world, "remove")) {
                    if (confirmRemoval(world, `area ${selected}`)) send(world, { type: "removeArea", area: selected });
                } else if (selected && keys.pressed.has("Escape")) pick(world, null);
                state.cursor = null;
                const hit = state.drawing && pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
                if (hit) {
                    const [x, z] = snapAreaCorner(world, hit[0], hit[2]);
                    state.cursor = [x, hit[1], z];
                }
            },
        },
    ],
};
