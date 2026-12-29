/** Small quaternion and pose helpers for posing vehicle parts. Quaternions are [x, y, z, w]. */

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export const IDENTITY: Quat = [0, 0, 0, 1];

/** Rotation of `angle` radians about a unit axis. */
export function axisAngle(axis: Vec3, angle: number): Quat {
    const s = Math.sin(angle / 2);
    return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

/** a then b in the parent's frame: the rotation a·b (b applied first, in a's frame). */
export function multiply(a: Quat, b: Quat): Quat {
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ];
}

/** v rotated by q. */
export function rotate(q: Quat, v: Vec3): Vec3 {
    const [x, y, z, w] = q;
    // t = 2 · (q.xyz × v); v' = v + w·t + q.xyz × t
    const tx = 2 * (y * v[2] - z * v[1]);
    const ty = 2 * (z * v[0] - x * v[2]);
    const tz = 2 * (x * v[1] - y * v[0]);
    return [
        v[0] + w * tx + (y * tz - z * ty),
        v[1] + w * ty + (z * tx - x * tz),
        v[2] + w * tz + (x * ty - y * tx),
    ];
}

/** A placement with uniform scale. */
export interface Pose {
    translation: Vec3;
    rotation: Quat;
    scale: number;
}

/** A child's local pose placed in its parent's frame. */
export function compose(parent: Pose, local: Pose): Pose {
    const offset = rotate(parent.rotation, [
        local.translation[0] * parent.scale,
        local.translation[1] * parent.scale,
        local.translation[2] * parent.scale,
    ]);
    return {
        translation: [
            parent.translation[0] + offset[0],
            parent.translation[1] + offset[1],
            parent.translation[2] + offset[2],
        ],
        rotation: multiply(parent.rotation, local.rotation),
        scale: parent.scale * local.scale,
    };
}

/** Shortest signed difference b − a between two angles, in (−π, π]. */
export function angleDelta(a: number, b: number): number {
    let d = (b - a) % (Math.PI * 2);
    if (d > Math.PI) d -= Math.PI * 2;
    if (d <= -Math.PI) d += Math.PI * 2;
    return d;
}

/** A placement part of the way from one to another, `t` 0..1, turning the short way round. */
export function between(a: Pose, b: Pose, t: number): Pose {
    const mix = (from: number, to: number) => from + (to - from) * t;
    // The same turn has two quaternions: take the nearer.
    const side = a.rotation.reduce((sum, v, i) => sum + v * b.rotation[i]!, 0) < 0 ? -1 : 1;
    const turned = a.rotation.map((v, i) => mix(v, side * b.rotation[i]!));
    const length = Math.hypot(...turned) || 1;
    return {
        translation: a.translation.map((v, i) => mix(v, b.translation[i]!)) as Vec3,
        rotation: turned.map((v) => v / length) as Quat,
        scale: mix(a.scale, b.scale),
    };
}
