import { seasonShown } from "./seasons";
import {
    Camera,
    lookAtRotation,
    type Plugin,
    StandardRenderer,
    Transform,
    Viewports,
    type World,
} from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import { RenderLayers } from "@dylanebert/shallot/rendering";
import { Countryside } from "./countryside";
import { lightDrawing } from "./light-drawing";
import { ConnectPlugin } from "./protocol/local";
import { heightAt, shownMap, startPoint, Terrain } from "./terrain";
import { TerrainMaterial } from "./terrain/material";
import { TerrainView, updateChunks } from "./terrain/view";

/** Meters from the ground a new game starts at: a couple of fields across. */
export const START_DISTANCE = 260;

/**
 * RTS camera rig: a focus point on the ground, looked at from `distance` along a yaw/pitch.
 * Targets are set by input; the shown pose eases toward them each frame.
 */
export const RtsCamera = {
    create: () => ({
        camera: 0,
        /** focus point on the ground (target) */
        focusX: 0,
        focusZ: 0,
        yaw: Math.PI / 4,
        distance: START_DISTANCE,
        /** eased (shown) values */
        shownX: 0,
        shownY: 0,
        shownZ: 0,
        shownYaw: Math.PI / 4,
        shownDistance: START_DISTANCE,
        /** settings */
        minDistance: 15,
        /** set from the map size by fitToMap */
        maxDistance: 3700,
        /** pitch at min and max distance, radians: tilt toward the horizon when zoomed in */
        nearPitch: (32 * Math.PI) / 180,
        farPitch: (62 * Math.PI) / 180,
        /** a pitch to keep to at any distance, or null */
        pitch: null as number | null,
        /** pan speed in screen-heights per second at the current distance */
        panSpeed: 0.9,
        rotateSpeed: 1.8,
        /** screen-edge scroll band, CSS pixels (0 disables) */
        edgeBand: 12,
        /** per-frame easing factor at 60 fps */
        smoothing: 0.18,
        /** tools that may take the wheel: it doesn't zoom while any of these returns true */
        wheelClaims: [] as ((world: World) => boolean)[],
        /** the Terrain version fitToMap last saw */
        mapVersion: -1,
        /** which choice of a place to start from (see Countryside) it last went to */
        starts: 0,
    }),
};

export type RtsCameraState = ReturnType<typeof RtsCamera.create>;

const PAN_KEYS = {
    forward: ["KeyW", "ArrowUp"],
    back: ["KeyS", "ArrowDown"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
};

/**
 * Pitch for a distance: from nearPitch to farPitch across the zoom range, evenly per notch of zoom, since the
 * range runs from a single machine to the whole map.
 */
export function pitchFor(state: RtsCameraState, distance: number): number {
    const t = Math.log(distance / state.minDistance) / Math.log(state.maxDistance / state.minDistance);
    const c = Math.max(0, Math.min(1, t));
    return state.nearPitch + (state.farPitch - state.nearPitch) * c;
}

function anyHeld(held: ReadonlySet<string>, codes: string[]): boolean {
    for (const code of codes) if (held.has(code)) return true;
    return false;
}

/** Apply this frame's input to the camera targets. Exported for tests. */
export function applyInput(world: World, state: RtsCameraState, dt: number): void {
    const { keys, pointer, enabled } = world.resource(Devices);
    // Behind the menu the view stands still, also with the mouse left at the screen's edge.
    if (!enabled) return;
    const viewport = world.resource(Viewports).get(0);

    // Zoom: scroll changes distance multiplicatively so every notch feels the same.
    if (pointer.scroll !== 0 && !state.wheelClaims.some((claimed) => claimed(world))) {
        state.distance *= Math.exp(pointer.scroll * 0.002);
        state.distance = Math.max(state.minDistance, Math.min(state.maxDistance, state.distance));
    }
    if (keys.held.has("Equal") || keys.held.has("NumpadAdd")) state.distance *= Math.exp(-1.5 * dt);
    if (keys.held.has("Minus") || keys.held.has("NumpadSubtract"))
        state.distance *= Math.exp(1.5 * dt);
    state.distance = Math.max(state.minDistance, Math.min(state.maxDistance, state.distance));

    // Rotate: Q/E, or middle-mouse drag horizontally.
    if (keys.held.has("KeyQ")) state.yaw -= state.rotateSpeed * dt;
    if (keys.held.has("KeyE")) state.yaw += state.rotateSpeed * dt;
    if (pointer.middle) state.yaw -= pointer.deltaX * 0.006;

    // Pan direction in camera space: x = right, z = forward (away from the camera).
    let mx = 0;
    let mz = 0;
    if (anyHeld(keys.held, PAN_KEYS.forward)) mz += 1;
    if (anyHeld(keys.held, PAN_KEYS.back)) mz -= 1;
    if (anyHeld(keys.held, PAN_KEYS.right)) mx += 1;
    if (anyHeld(keys.held, PAN_KEYS.left)) mx -= 1;
    if (viewport && pointer.hover && state.edgeBand > 0 && !pointer.right && !pointer.middle) {
        if (pointer.x <= state.edgeBand) mx -= 1;
        if (pointer.x >= viewport.cssWidth - state.edgeBand) mx += 1;
        if (pointer.y <= state.edgeBand) mz += 1;
        if (pointer.y >= viewport.cssHeight - state.edgeBand) mz -= 1;
    }
    const len = Math.hypot(mx, mz);
    const sy = Math.sin(state.yaw);
    const cy = Math.cos(state.yaw);
    // Camera sits at +(sin yaw, cos yaw) from the focus, so forward on the ground is -(sin, cos).
    const fwdX = -sy;
    const fwdZ = -cy;
    const rightX = cy;
    const rightZ = -sy;
    if (len > 0) {
        const speed = (state.panSpeed * state.distance * dt) / len;
        state.focusX += (rightX * mx + fwdX * mz) * speed;
        state.focusZ += (rightZ * mx + fwdZ * mz) * speed;
    }

    // Right-drag: grab the ground and drag it.
    if (pointer.right && (pointer.deltaX !== 0 || pointer.deltaY !== 0)) {
        const height = viewport?.cssHeight || 800;
        const metersPerPixel = (state.distance * 1.2) / height;
        state.focusX -= (rightX * pointer.deltaX - fwdX * pointer.deltaY) * metersPerPixel;
        state.focusZ -= (rightZ * pointer.deltaX - fwdZ * pointer.deltaY) * metersPerPixel;
    }

    const limit = (world.resource(Terrain).map?.settings.size ?? 4096) / 2;
    state.focusX = Math.max(-limit, Math.min(limit, state.focusX));
    state.focusZ = Math.max(-limit, Math.min(limit, state.focusZ));
}

/** Ease the shown pose toward the targets and write the camera transform. */
export function updatePose(world: World, state: RtsCameraState, dt: number): void {
    const t = 1 - (1 - state.smoothing) ** (dt * 60);
    const map = shownMap(world);
    const height = map ? heightAt(map, state.focusX, state.focusZ) : 0;
    state.shownX += (state.focusX - state.shownX) * t;
    state.shownZ += (state.focusZ - state.shownZ) * t;
    state.shownY += (height - state.shownY) * t;
    state.shownYaw += (state.yaw - state.shownYaw) * t;
    state.shownDistance += (state.distance - state.shownDistance) * t;

    const pitch = state.pitch ?? pitchFor(state, state.shownDistance);
    const cp = Math.cos(pitch);
    const ex = state.shownX + state.shownDistance * cp * Math.sin(state.shownYaw);
    let ey = state.shownY + state.shownDistance * Math.sin(pitch);
    const ez = state.shownZ + state.shownDistance * cp * Math.cos(state.shownYaw);
    // Never dip the eye into a hill between it and the focus.
    if (map) ey = Math.max(ey, heightAt(map, ex, ez) + 4);

    const transform = world.storage(Transform);
    transform.translation.set(state.camera, ex, ey, ez);
    const [qx, qy, qz, qw] = lookAtRotation(ex, ey, ez, state.shownX, state.shownY, state.shownZ);
    transform.rotation.set(state.camera, qx, qy, qz, qw);
    updateChunks(world, [ex, ey, ez]);
    const ground = world.resource(TerrainView).material;
    const { snow, dull, fresh } = seasonShown(world);
    if (ground) world.resource(TerrainMaterial).update(ground, { eyeX: ex, eyeY: ey, eyeZ: ez, snow, dull, fresh });
}

/** Look at the farmable ground nearest the middle of the map, from the starting distance. */
export function lookAtStart(world: World): void {
    const state = world.resource(RtsCamera);
    const map = shownMap(world);
    [state.focusX, state.focusZ] = world.resource(Countryside).start ?? (map ? startPoint(map) : [0, 0]);
    state.distance = START_DISTANCE;
    snapPose(world);
}

/** Match the zoom range, camera far plane and pan limits to the current map size. */
export function fitToMap(world: World): void {
    const state = world.resource(RtsCamera);
    const size = world.resource(Terrain).map?.settings.size ?? 4096;
    state.maxDistance = size * 0.9;
    state.distance = Math.min(state.distance, state.maxDistance);
    const limit = size / 2;
    state.focusX = Math.max(-limit, Math.min(limit, state.focusX));
    state.focusZ = Math.max(-limit, Math.min(limit, state.focusZ));
    if (state.camera) world.storage(Camera).far.set(state.camera, size * 4 + 500);
}

/** Jump the shown pose to the targets (no easing), e.g. after regenerating the world. */
export function snapPose(world: World): void {
    const state = world.resource(RtsCamera);
    state.shownX = state.focusX;
    state.shownZ = state.focusZ;
    state.shownYaw = state.yaw;
    state.shownDistance = state.distance;
    const map = shownMap(world);
    state.shownY = map ? heightAt(map, state.focusX, state.focusZ) : 0;
}

/** Vertical angle the camera takes in, radians, and the widest screen that is allowed for, across by down. */
const VIEW_ANGLE = Math.PI / 3;
const WIDEST = 3.6;
/** Half the angle from corner to corner of such a screen. */
const HALF_ACROSS = Math.atan(Math.tan(VIEW_ANGLE / 2) * Math.hypot(1, WIDEST));

/** Whether any of a ball in the world may be in view, for leaving out what isn't. Something just outside counts as in view too. */
export function mayBeSeen(world: World, x: number, y: number, z: number, radius: number): boolean {
    const { camera, shownX, shownY, shownZ } = world.resource(RtsCamera);
    if (!camera) return true;
    const { translation } = world.storage(Transform);
    const [ex, ey, ez] = [translation.x.get(camera), translation.y.get(camera), translation.z.get(camera)];
    const [dx, dy, dz] = [x - ex, y - ey, z - ez];
    const [fx, fy, fz] = [shownX - ex, shownY - ey, shownZ - ez];
    const ahead = (dx * fx + dy * fy + dz * fz) / Math.max(1e-6, Math.hypot(fx, fy, fz));
    const aside = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - ahead * ahead));
    return aside * Math.cos(HALF_ACROSS) - ahead * Math.sin(HALF_ACROSS) <= radius;
}

export const RtsCameraPlugin: Plugin = {
    name: "RtsCamera",
    // The ground under it looks as the time of year has it.
    dependencies: [ConnectPlugin],
    initialize(world) {
        const state = world.resource(RtsCamera);
        const camera = world.create();
        world.add(camera, Transform);
        world.add(camera, Camera, { clearColor: 0x8fb4d8, far: 17_000 });
        world.add(camera, StandardRenderer);
        // A mask of no layers: the map is there to click on, but none of it is drawn.
        if (lightDrawing()) world.add(camera, RenderLayers, { mask: 0 });
        state.camera = camera;
        fitToMap(world);
        lookAtStart(world);
        updatePose(world, state, 0);
    },
    systems: [
        {
            name: "RtsCamera/Update",
            update(world) {
                const state = world.resource(RtsCamera);
                const dt = Math.min(world.time.deltaTime, 0.1);
                const version = world.resource(Terrain).version;
                if (version !== state.mapVersion) {
                    state.mapVersion = version;
                    fitToMap(world);
                }
                const { starts } = world.resource(Countryside);
                if (starts !== state.starts) {
                    state.starts = starts;
                    lookAtStart(world);
                }
                applyInput(world, state, dt);
                updatePose(world, state, dt);
            },
        },
    ],
};
