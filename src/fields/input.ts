import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { confirmRemoval } from "../removal";
import { addCorner, cancelDrawing, deleteField, fieldAt, Fields, FieldsPlugin, finishField, selectField, undoCorner } from ".";
import { cornerOnLand, outlineClick, pickAt } from "../view/ground";

/**
 * Handle one left click at a canvas position: while drawing, place a corner or close the outline; else
 * select the field under it. The interaction plugin sends clicks here while the field tool is active.
 */
export function click(world: World, x: number, y: number): void {
    const state = world.resource(Fields);
    if (state.mode === "drawing") {
        const act = outlineClick(world, state, x, y);
        if (act === "close") finishField(world);
        else if (act) addCorner(world, ...cornerOnLand(world, ...act));
        return;
    }
    const hit = pickAt(world, x, y);
    selectField(world, hit ? (fieldAt(world, hit[0], hit[2])?.id ?? 0) : 0);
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

                // F and clicks come through the build menu's input (src/interaction.ts).
                if (state.mode === "drawing") {
                    if (keys.pressed.has("Escape")) cancelDrawing(world);
                    if (keys.pressed.has("Backspace")) undoCorner(world);
                    if (keys.pressed.has("Enter") || keys.pressed.has("NumpadEnter")) finishField(world);
                } else if (state.selected && (keys.pressed.has("Delete") || keys.pressed.has("Escape"))) {
                    if (keys.pressed.has("Delete") && !state.list.find((f) => f.id === state.selected)?.owner) {
                        if (confirmRemoval(world, `field ${state.selected}`)) deleteField(world, state.selected);
                    }
                    if (keys.pressed.has("Escape")) selectField(world, 0);
                }

                // What is under the cursor, for the preview line and hover outline.
                state.cursor = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
                const hovered =
                    state.mode === "idle" && state.cursor
                        ? (fieldAt(world, state.cursor[0], state.cursor[2])?.id ?? 0)
                        : 0;
                if (hovered !== state.hovered) state.hovered = hovered;
            },
        },
    ],
};
