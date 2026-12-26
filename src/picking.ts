import { Camera, Transform, Viewports, type World } from "@dylanebert/shallot";
import { type Heightmap, heightAt, RESOLUTION } from "./terrain/generate";

export type Vec3 = [number, number, number];

/** Rotate v by unit quaternion q. */
function rotate(q: readonly number[], v: Vec3): Vec3 {
    const [qx, qy, qz, qw] = q as [number, number, number, number];
    // t = 2 * cross(q.xyz, v); v' = v + w * t + cross(q.xyz, t)
    const tx = 2 * (qy * v[2] - qz * v[1]);
    const ty = 2 * (qz * v[0] - qx * v[2]);
    const tz = 2 * (qx * v[1] - qy * v[0]);
    return [
        v[0] + qw * tx + (qy * tz - qz * ty),
        v[1] + qw * ty + (qz * tx - qx * tz),
        v[2] + qw * tz + (qx * ty - qy * tx),
    ];
}

/**
 * The world-space ray under a point of the canvas (CSS pixels from its top-left), for a
 * perspective camera entity. Shallot cameras look down their local −Z with +Y up, and `fov`
 * is vertical, in degrees.
 */
export function screenRay(
    world: World,
    camera: number,
    x: number,
    y: number,
): { origin: Vec3; direction: Vec3 } | null {
    const viewport = world.resource(Viewports).get(0);
    if (!viewport || viewport.cssWidth === 0 || viewport.cssHeight === 0) return null;
    const transform = world.storage(Transform);
    const origin: Vec3 = [
        transform.translation.x.get(camera),
        transform.translation.y.get(camera),
        transform.translation.z.get(camera),
    ];
    const q = [
        transform.rotation.x.get(camera),
        transform.rotation.y.get(camera),
        transform.rotation.z.get(camera),
        transform.rotation.w.get(camera),
    ];
    const tanHalf = Math.tan((world.storage(Camera).fov.get(camera) * Math.PI) / 360);
    const aspect = viewport.cssWidth / viewport.cssHeight;
    const ndcX = (x / viewport.cssWidth) * 2 - 1;
    const ndcY = 1 - (y / viewport.cssHeight) * 2;
    const local: Vec3 = [ndcX * tanHalf * aspect, ndcY * tanHalf, -1];
    const d = rotate(q, local);
    const len = Math.hypot(d[0], d[1], d[2]);
    return { origin, direction: [d[0] / len, d[1] / len, d[2] / len] };
}

/**
 * Where a ray first meets the terrain, or null if it misses the map. Marches in steps of half a
 * heightmap cell, then bisects the crossing.
 */
export function pickTerrain(map: Heightmap, origin: Vec3, direction: Vec3): Vec3 | null {
    const half = map.settings.size / 2;
    const step = (map.settings.size / (RESOLUTION - 1)) * 0.5;
    const at = (t: number): Vec3 => [
        origin[0] + direction[0] * t,
        origin[1] + direction[1] * t,
        origin[2] + direction[2] * t,
    ];
    const above = (p: Vec3) => p[1] - heightAt(map, p[0], p[2]);

    // Start where the ray enters the map's box (x/z square, y within the terrain's range).
    let t0 = 0;
    let t1 = Infinity;
    const lo: Vec3 = [-half, map.min - 1, -half];
    const hi: Vec3 = [half, map.max + 1, half];
    for (let axis = 0; axis < 3; axis++) {
        const o = origin[axis]!;
        const d = direction[axis]!;
        if (Math.abs(d) < 1e-9) {
            if (o < lo[axis]! || o > hi[axis]!) return null;
            continue;
        }
        let a = (lo[axis]! - o) / d;
        let b = (hi[axis]! - o) / d;
        if (a > b) [a, b] = [b, a];
        t0 = Math.max(t0, a);
        t1 = Math.min(t1, b);
    }
    if (t0 > t1) return null;

    let prev = t0;
    if (above(at(prev)) <= 0) return at(prev);
    for (let t = t0 + step; t <= t1 + step; t += step) {
        const current = Math.min(t, t1);
        if (above(at(current)) <= 0) {
            let a = prev;
            let b = current;
            for (let i = 0; i < 16; i++) {
                const mid = (a + b) / 2;
                if (above(at(mid)) > 0) a = mid;
                else b = mid;
            }
            return at(b);
        }
        prev = current;
        if (current === t1) break;
    }
    return null;
}

/**
 * How far along a ray it first meets a box of `size` centered on a pose and turned with it, or null if it
 * misses. 0 when the ray starts inside.
 */
export function rayBox(
    origin: Vec3,
    direction: Vec3,
    pose: { translation: Vec3; rotation: readonly number[] },
    size: readonly number[],
): number | null {
    // Into the box's frame: the inverse of a unit quaternion is its conjugate.
    const [qx, qy, qz, qw] = pose.rotation as [number, number, number, number];
    const inverse = [-qx, -qy, -qz, qw];
    const [cx, cy, cz] = pose.translation;
    const o = rotate(inverse, [origin[0] - cx, origin[1] - cy, origin[2] - cz]);
    const d = rotate(inverse, direction);
    let near = 0;
    let far = Infinity;
    for (let axis = 0; axis < 3; axis++) {
        const half = size[axis]! / 2;
        if (Math.abs(d[axis]!) < 1e-9) {
            if (Math.abs(o[axis]!) > half) return null;
            continue;
        }
        const a = (-half - o[axis]!) / d[axis]!;
        const b = (half - o[axis]!) / d[axis]!;
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
    }
    return near <= far ? near : null;
}

/** Canvas position (CSS pixels) of a world point, or null when it is behind the camera. */
export function projectToScreen(world: World, camera: number, point: Vec3): [number, number] | null {
    const viewport = world.resource(Viewports).get(0);
    if (!viewport) return null;
    const transform = world.storage(Transform);
    const eye: Vec3 = [
        transform.translation.x.get(camera),
        transform.translation.y.get(camera),
        transform.translation.z.get(camera),
    ];
    // The inverse of a unit quaternion is its conjugate.
    const inverse = [
        -transform.rotation.x.get(camera),
        -transform.rotation.y.get(camera),
        -transform.rotation.z.get(camera),
        transform.rotation.w.get(camera),
    ];
    const local = rotate(inverse, [point[0] - eye[0], point[1] - eye[1], point[2] - eye[2]]);
    if (local[2] >= -1e-6) return null;
    const tanHalf = Math.tan((world.storage(Camera).fov.get(camera) * Math.PI) / 360);
    const aspect = viewport.cssWidth / viewport.cssHeight;
    const ndcX = local[0] / (-local[2] * tanHalf * aspect);
    const ndcY = local[1] / (-local[2] * tanHalf);
    return [((ndcX + 1) / 2) * viewport.cssWidth, ((1 - ndcY) / 2) * viewport.cssHeight];
}
