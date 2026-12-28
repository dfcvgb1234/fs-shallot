import { Camera, Transform, Viewports, type World } from "@dylanebert/shallot";
import { rotate, type Vec3 } from "../picking";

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
