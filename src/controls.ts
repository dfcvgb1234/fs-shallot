import type { World } from "@dylanebert/shallot";
import { type Checks, within, yesNo } from "./preferences";
import { RtsCamera } from "./rts-camera";
import { type ChangedKeys, changedKeys, changeKeys } from "./shortcuts";

/** The choices on the Controls page. The speeds are multiples of the usual ones. */
export interface Controls {
    keys: ChangedKeys;
    moveSpeed: number;
    turnSpeed: number;
    zoomSpeed: number;
    /** whether the pointer at the edge of the screen moves the view */
    edges: boolean;
    /** whether the wheel zooms the other way */
    zoomInverted: boolean;
}

export const VIEW_SPEEDS = { least: 0.25, most: 3 };
const speed = within(VIEW_SPEEDS.least, VIEW_SPEEDS.most);

export const CONTROLS: Checks<Controls> = {
    // Which of them make sense is seen as they are taken up.
    keys: (value) => typeof value === "object" && value !== null,
    moveSpeed: speed,
    turnSpeed: speed,
    zoomSpeed: speed,
    edges: yesNo,
    zoomInverted: yesNo,
};

export function currentControls(world: World): Controls {
    const { moveSpeed, turnSpeed, zoomSpeed, edges, zoomInverted } = world.resource(RtsCamera);
    return { keys: changedKeys(world), moveSpeed, turnSpeed, zoomSpeed, edges, zoomInverted };
}

export function applyControls(world: World, { keys, ...view }: Partial<Controls>): void {
    Object.assign(world.resource(RtsCamera), view);
    if (keys) changeKeys(world, keys);
}
