import { expect, test } from "bun:test";
import { createApp, resizeViewport } from "@dylanebert/shallot";
import { pointerWheel, pressKey, releaseKey } from "@dylanebert/shallot/input";
import { applyInput, pitchFor, RtsCamera } from "./rts-camera";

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
