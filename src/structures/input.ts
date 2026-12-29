import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { confirmRemoval } from "../removal";
import { RtsCamera } from "../rts-camera";
import { pick, picked } from "../selection";
import { pickAt } from "../view/ground";
import { send } from "../protocol";
import { pressed } from "../shortcuts";
import { moveGhost, Placing, rotatePlacing } from "./placing";

/** Radians a pixel of Ctrl+wheel turns the structure being placed: about 5° a notch. */
const WHEEL_TURN = Math.PI / 36 / 100;
/** Share of the wheel's remaining turn made each frame at 60 fps. */
const TURN_SMOOTHING = 0.25;

/** Whether the wheel turns the structure being placed (Ctrl held) rather than zooming the camera. */
export function wheelTurnsStructure(world: World): boolean {
    const { held } = world.resource(Devices).keys;
    return world.resource(Placing).ghost !== null && (held.has("ControlLeft") || held.has("ControlRight"));
}

/** Take this frame's Ctrl+wheel and ease the heading by it. Scrolling up turns the way R does. */
export function turnWithWheel(world: World, dt: number): void {
    const state = world.resource(Placing);
    if (wheelTurnsStructure(world)) state.turning -= world.resource(Devices).pointer.scroll * WHEEL_TURN;
    if (state.turning === 0) return;
    const left = state.turning * (1 - TURN_SMOOTHING) ** (dt * 60);
    const rest = Math.abs(left) < 1e-4 ? 0 : left;
    state.heading = (state.heading + state.turning - rest) % (Math.PI * 2);
    state.turning = rest;
}

export const StructuresInputPlugin: Plugin = {
    name: "StructuresInput",
    initialize(world) {
        world.resource(RtsCamera).wheelClaims.push(wheelTurnsStructure);
    },
    systems: [
        {
            name: "Structures/Input",
            update(world) {
                const state = world.resource(Placing);
                const { keys, pointer } = world.resource(Devices);
                const selected = picked(world, "structure");
                if (state.ghost) {
                    if (pressed(world, "turn")) rotatePlacing(world, keys.held.has("ShiftLeft") || keys.held.has("ShiftRight") ? -1 : 1);
                    turnWithWheel(world, Math.min(world.time.deltaTime, 0.1));
                    const cursor = pointer.hover ? pickAt(world, pointer.x, pointer.y) : null;
                    moveGhost(world, cursor ? [cursor[0], cursor[2]] : null);
                } else if (selected && pressed(world, "remove")) {
                    if (confirmRemoval(world, `structure ${selected}`)) send(world, { type: "demolish", building: selected });
                } else if (selected && keys.pressed.has("Escape")) pick(world, null);
            },
        },
    ],
};
