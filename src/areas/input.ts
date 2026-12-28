import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { Fields } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Intake } from "../planning/intake";
import { confirmRemoval } from "../removal";
import { pick, picked } from "../selection";
import { addAreaCorner, Areas, AreasPlugin, cancelArea, deleteArea, finishArea, undoAreaCorner } from ".";
import { cornerOnLand, nearestCorner, outlineClick, pickAt } from "../view/ground";

/** Where a corner placed at (x, z) lands: on a nearby corner of a field or another area. */
export function snapAreaCorner(world: World, x: number, z: number): Point2 {
    const { areas, fields } = world.resource(Intake);
    const corners = [...world.resource(Areas).list, ...world.resource(Fields).list, ...areas, ...fields].flatMap((a) => a.points);
    const snapped = nearestCorner(world, x, z, corners);
    return snapped ? [snapped[0], snapped[1]] : cornerOnLand(world, x, z);
}

/** Close the outline, and pick the area that comes of it. */
function close(world: World): void {
    const area = finishArea(world);
    if (area) pick(world, { kind: "area", id: area.id });
}

/** Handle one left click at a canvas position while drawing: place a corner or close the outline. */
export function areaClick(world: World, x: number, y: number): void {
    const state = world.resource(Areas);
    const act = outlineClick(world, state, x, y);
    if (act === "close") close(world);
    else if (act) addAreaCorner(world, ...snapAreaCorner(world, ...act));
}

export const AreasInputPlugin: Plugin = {
    name: "AreasInput",
    dependencies: [AreasPlugin],
    systems: [
        {
            name: "Areas/Input",
            update(world) {
                const state = world.resource(Areas);
                const { keys, pointer } = world.resource(Devices);
                const selected = picked(world, "area");
                if (state.drawing) {
                    if (keys.pressed.has("Escape")) cancelArea(world);
                    if (keys.pressed.has("Backspace")) undoAreaCorner(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) close(world);
                } else if (selected && keys.pressed.has("Delete")) {
                    if (confirmRemoval(world, `area ${selected}`)) deleteArea(world, selected);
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
