import { expect, test } from "bun:test";
import { Camera, createApp, lookAtRotation, resizeViewport, Transform } from "@dylanebert/shallot";
import { pickTerrain, rayBox } from "./picking";
import { DEFAULT_SETTINGS, generateHeightmap, heightAt } from "./terrain/generate";
import { projectToScreen, screenRay } from "./view/screen";

// Gentle terrain, so no hill blocks the line of sight in these poses.
const map = generateHeightmap({ ...DEFAULT_SETTINGS, coast: 0, mountainCoverage: 0, seed: 21 });

async function cameraLookingAt(eye: [number, number, number], target: [number, number, number]) {
    const app = await createApp({ defaults: false, plugins: [] });
    resizeViewport(app.world, 0, 1200, 800, 1);
    const camera = app.world.create();
    app.world.add(camera, Transform, { translation: eye, rotation: lookAtRotation(...eye, ...target) });
    app.world.add(camera, Camera, { fov: 60 });
    return { app, camera };
}

test("the screen center hits the point the camera looks at", async () => {
    const target: [number, number, number] = [10, heightAt(map, 10, -20), -20];
    const { app, camera } = await cameraLookingAt([60, 70, 40], target);
    try {
        const ray = screenRay(app.world, camera, 600, 400)!;
        const hit = pickTerrain(map, ray.origin, ray.direction)!;
        expect(hit).not.toBeNull();
        expect(Math.hypot(hit[0] - target[0], hit[2] - target[2])).toBeLessThan(0.5);
        expect(hit[1]).toBeCloseTo(heightAt(map, hit[0], hit[2]), 1);
    } finally {
        app.dispose();
    }
});

test("picking and projecting are inverses, and right of center lands right on screen", async () => {
    const { app, camera } = await cameraLookingAt([0, 90, 90], [0, 0, 0]);
    try {
        for (const [x, y] of [
            [200, 300],
            [900, 650],
            [1100, 150],
        ] as const) {
            const ray = screenRay(app.world, camera, x, y)!;
            const hit = pickTerrain(map, ray.origin, ray.direction);
            if (!hit) continue;
            const back = projectToScreen(app.world, camera, hit)!;
            expect(back[0]).toBeCloseTo(x, 0);
            expect(back[1]).toBeCloseTo(y, 0);
        }
        // Camera at +z looking toward -z: screen right is world +x.
        const ray = screenRay(app.world, camera, 1000, 400)!;
        const right = pickTerrain(map, ray.origin, ray.direction)!;
        expect(right[0]).toBeGreaterThan(10);
    } finally {
        app.dispose();
    }
});

test("a ray pointing at the sky misses", async () => {
    const { app, camera } = await cameraLookingAt([0, 50, 50], [0, 80, 0]);
    try {
        const ray = screenRay(app.world, camera, 600, 100)!;
        expect(pickTerrain(map, ray.origin, ray.direction)).toBeNull();
    } finally {
        app.dispose();
    }
});

test("a ray meets a turned box at its near face, and misses beside it", () => {
    const turned = { translation: [10, 0, 0] as [number, number, number], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] };
    // 2 wide and 8 long, turned a quarter: the length lies along x.
    expect(rayBox([0, 0, 0], [1, 0, 0], turned, [2, 2, 8])).toBeCloseTo(6);
    expect(rayBox([0, 0, 1.5], [1, 0, 0], turned, [2, 2, 8])).toBeNull();
    expect(rayBox([20, 0, 0], [1, 0, 0], turned, [2, 2, 8])).toBeNull(); // behind
    expect(rayBox([10, 0, 0], [1, 0, 0], turned, [2, 2, 8])).toBe(0); // inside
});
