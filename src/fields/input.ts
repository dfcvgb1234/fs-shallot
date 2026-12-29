import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { confirmRemoval } from "../removal";
import { pick, picked } from "../selection";
import { ask, send } from "../protocol";
import { cornerOnLand, outlineClick, pickAt } from "../view/ground";
import { pressed } from "../shortcuts";
import { addCorner, cancelDrawing, FieldDraft, finishField, undoCorner } from "./draft";

/** Handle one left click at a canvas position while drawing: place a corner or close the outline. */
export function click(world: World, x: number, y: number): void {
    const act = outlineClick(world, world.resource(FieldDraft), x, y);
    if (act === "close") finishField(world);
    else if (act) addCorner(world, ...cornerOnLand(world, ...act));
}

export const FieldsInputPlugin: Plugin = {
    name: "FieldsInput",
    systems: [
        {
            name: "Fields/Input",
            update(world) {
                const state = world.resource(FieldDraft);
                const { keys, pointer } = world.resource(Devices);
                const selected = picked(world, "field");

                // F and clicks come through the build tools' input (../build).
                if (state.drawing) {
                    if (keys.pressed.has("Escape")) cancelDrawing(world);
                    if (keys.pressed.has("Backspace")) undoCorner(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishField(world);
                } else if (selected && pressed(world, "remove")) {
                    // A neighbour's stays.
                    ask(world, "field", { id: selected, crop: null }).then((field) => {
                        if (field?.neighbour === null && confirmRemoval(world, `field ${selected}`)) send(world, { type: "removeField", field: selected });
                    });
                } else if (selected && keys.pressed.has("Escape")) pick(world, null);

                // What is under the cursor, for the preview line.
                state.cursor = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
            },
        },
    ],
};
