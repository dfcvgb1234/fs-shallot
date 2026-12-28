import { expect, test } from "bun:test";
import { createApp, resizeViewport } from "@dylanebert/shallot";
import { Devices, pointerWheel, pressKey, releaseKey } from "@dylanebert/shallot/input";
import { applyInput, pitchFor, RtsCamera } from "./rts-camera";
import { Structures, VehicleBarn } from "./structures";
import { turnWithWheel, wheelTurnsStructure } from "./structures/input";
import { Placing } from "./structures/placing";

async function world() {
    const app = await createApp({ defaults: false, plugins: [] });
    resizeViewport(app.world, 0, 1280, 720, 1);
    return app;
}

test("W pans the focus away from the camera, along the current yaw", async () => {
    const app = await world();
    try {
        const state = app.world.resource(RtsCamera);
        state.yaw = 0; // camera sits at +z, looking toward -z
        pressKey(app.world, "KeyW");
        applyInput(app.world, state, 0.5);
        releaseKey(app.world, "KeyW");
        expect(state.focusZ).toBeLessThan(-1);
        expect(Math.abs(state.focusX)).toBeLessThan(1e-9);

        state.focusX = state.focusZ = 0;
        state.yaw = Math.PI / 2; // camera at +x, so "right" is -z
        pressKey(app.world, "KeyD");
        applyInput(app.world, state, 0.5);
        expect(state.focusZ).toBeLessThan(-1);
        expect(Math.abs(state.focusX)).toBeLessThan(1e-9);
    } finally {
        app.dispose();
    }
});

test("scrolling zooms within limits, and pitch steepens as you zoom out", async () => {
    const app = await world();
    try {
        const state = app.world.resource(RtsCamera);
        const before = state.distance;
        pointerWheel(app.world, -300);
        applyInput(app.world, state, 1 / 60);
        expect(state.distance).toBeLessThan(before);
        pointerWheel(app.world, 1e6);
        applyInput(app.world, state, 1 / 60);
        expect(state.distance).toBe(state.maxDistance);
        expect(pitchFor(state, state.maxDistance)).toBeGreaterThan(pitchFor(state, state.minDistance));
    } finally {
        app.dispose();
    }
});

test("Ctrl+wheel turns the building being placed, smoothly, instead of zooming", async () => {
    const app = await world();
    try {
        const camera = app.world.resource(RtsCamera);
        const state = app.world.resource(Placing);
        camera.wheelClaims.push(wheelTurnsStructure);
        const distance = camera.distance;
        const wheel = (delta: number) => {
            app.world.resource(Devices).pointer.scroll = delta;
            applyInput(app.world, camera, 1 / 60);
            turnWithWheel(app.world, 1 / 60);
        };
        pressKey(app.world, "ControlLeft");
        // Nothing to turn: the wheel still zooms.
        wheel(-100);
        expect(camera.distance).toBeLessThan(distance);
        expect(state.heading).toBe(0);

        state.ghost = new VehicleBarn();
        const zoomed = camera.distance;
        wheel(-100);
        expect(camera.distance).toBe(zoomed);
        // The notch is spread over frames, then stops at 5°.
        const first = state.heading;
        expect(first).toBeGreaterThan(0);
        expect(first).toBeLessThan(Math.PI / 36);
        releaseKey(app.world, "ControlLeft");
        for (let i = 0; i < 60; i++) wheel(0);
        expect(state.heading).toBeCloseTo(Math.PI / 36, 6);
        expect(state.turning).toBe(0);

        // Without Ctrl it zooms; with it, scrolling down turns back.
        wheel(-100);
        expect(camera.distance).toBeLessThan(zoomed);
        expect(state.heading).toBeCloseTo(Math.PI / 36, 6);
        pressKey(app.world, "ControlRight");
        wheel(100);
        for (let i = 0; i < 60; i++) wheel(0);
        expect(state.heading).toBeCloseTo(0, 6);
    } finally {
        app.dispose();
    }
});

test("panning is clamped to the map", async () => {
    const app = await world();
    try {
        const state = app.world.resource(RtsCamera);
        pressKey(app.world, "KeyA");
        for (let i = 0; i < 400; i++) applyInput(app.world, state, 0.1);
        expect(Math.abs(state.focusX)).toBeLessThanOrEqual(2048);
        expect(Math.abs(state.focusZ)).toBeLessThanOrEqual(2048);
    } finally {
        app.dispose();
    }
});
