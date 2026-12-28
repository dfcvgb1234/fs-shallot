import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { confirmRemoval } from "../removal";
import { pick, picked } from "../selection";
import { addCorner, cancelDrawing, deleteField, fieldAt, fieldById, Fields, FieldsPlugin, finishField, undoCorner } from ".";
import { cornerOnLand, outlineClick, pickAt } from "../view/ground";

/** Close the outline, and pick the field that makes. */
function close(world: World): void {
    const field = finishField(world);
    if (field) pick(world, { kind: "field", id: field.id });
}

/**
 * Handle one left click at a canvas position: while drawing, place a corner or close the outline; else
 * select the field under it. The interaction plugin sends clicks here while the field tool is active.
 */
export function click(world: World, x: number, y: number): void {
    const state = world.resource(Fields);
    if (state.mode === "drawing") {
        const act = outlineClick(world, state, x, y);
        if (act === "close") close(world);
        else if (act) addCorner(world, ...cornerOnLand(world, ...act));
        return;
    }
    const hit = pickAt(world, x, y);
    const field = hit && fieldAt(world, hit[0], hit[2]);
    pick(world, field && { kind: "field", id: field.id });
}

export const FieldsInputPlugin: Plugin = {
    name: "FieldsInput",
    dependencies: [FieldsPlugin],
    systems: [
        {
            name: "Fields/Input",
            update(world) {
                const state = world.resource(Fields);
                const { keys, pointer } = world.resource(Devices);
                const selected = picked(world, "field");

                // F and clicks come through the build menu's input (src/interaction.ts).
                if (state.mode === "drawing") {
                    if (keys.pressed.has("Escape")) cancelDrawing(world);
                    if (keys.pressed.has("Backspace")) undoCorner(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) close(world);
                } else if (selected && (keys.pressed.has("Delete") || keys.pressed.has("Escape"))) {
                    if (keys.pressed.has("Delete") && fieldById(world, selected)?.owner === 0) {
                        if (confirmRemoval(world, `field ${selected}`)) deleteField(world, selected);
                    }
                    if (keys.pressed.has("Escape")) pick(world, null);
                }

                // What is under the cursor, for the preview line.
                state.cursor = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
            },
        },
    ],
};
