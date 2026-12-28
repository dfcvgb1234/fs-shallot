import { Transform, type World } from "@dylanebert/shallot";
import { drawLine } from "@dylanebert/shallot/extras";
import { pickTerrain, projectToScreen, screenRay, type Vec3 } from "../picking";
import { mayBeSeen, RtsCamera } from "../rts-camera";
import { heightAt, type Heightmap, RESOLUTION, shownMap } from "../terrain";
import { type Point2, polygonArea, selfIntersects } from "./geometry";

/**
 * Drawing on the ground: an outline whose corners are clicked one by one, shared by fields and ground areas,
 * and the lines and posts that show it.
 */

/** Pixels: a click this close to the first corner closes the outline. */
const CLOSE_RADIUS = 14;
/** Seconds: two clicks this close together count as a double-click. */
export const DOUBLE_CLICK = 0.35;

/** The outline a tool is drawing. */
export interface Outline {
    /** corners placed so far */
    draft: Point2[];
    /** why the last corner or closing was refused, or "" */
    message: string;
    lastClick: { time: number; x: number; y: number };
}

/** Add a corner. Refuses one that would make the outline cross itself. */
export function addOutlineCorner(outline: Outline, x: number, z: number): boolean {
    const next = [...outline.draft, [x, z] as Point2];
    if (selfIntersects(next, true)) {
        outline.message = "That corner would make the outline cross itself";
        return false;
    }
    outline.draft = next;
    outline.message = "";
    return true;
}

/** Why an outline can't be closed, or "". `what` names it ("A field"); `minArea` is in m². */
export function outlineProblem(points: readonly Point2[], what: string, minArea: number): string {
    if (points.length < 3) return `${what} needs at least 3 corners`;
    if (selfIntersects(points)) return "The outline crosses itself; move or remove a corner";
    if (polygonArea(points) < minArea) return `Too small: ${what[0]!.toLowerCase()}${what.slice(1)} needs at least ${minArea} m²`;
    return "";
}

/** What a click at a canvas position does to an outline: close it, add a corner at a ground point, or nothing. */
export function outlineClick(world: World, outline: Outline, x: number, y: number): "close" | Point2 | null {
    const now = world.time.realElapsed;
    const last = outline.lastClick;
    const isDouble = now - last.time < DOUBLE_CLICK && Math.hypot(x - last.x, y - last.y) < 6;
    outline.lastClick = { time: now, x, y };
    // The first click of the pair placed the last corner.
    if (isDouble && outline.draft.length >= 3) return "close";
    if (outline.draft.length >= 3 && nearFirstCorner(world, outline.draft, x, y)) return "close";
    const hit = pickAt(world, x, y);
    return hit ? [hit[0], hit[2]] : null;
}

/** Area of an outline being drawn, closed through the cursor. */
export function outlineArea(draft: readonly Point2[], cursor: Vec3 | null): number {
    const points = cursor ? [...draft, [cursor[0], cursor[2]] as Point2] : draft;
    return points.length >= 3 ? polygonArea(points) : 0;
}

/** The terrain point under a canvas position (CSS pixels), or null. */
export function pickAt(world: World, x: number, y: number): Vec3 | null {
    const map = shownMap(world);
    const camera = world.resource(RtsCamera).camera;
    if (!map || !camera) return null;
    const ray = screenRay(world, camera, x, y);
    return ray ? pickTerrain(map, ray.origin, ray.direction) : null;
}

/** Whether a canvas position is within CLOSE_RADIUS pixels of the first draft corner on screen. */
function nearFirstCorner(world: World, draft: readonly Point2[], x: number, y: number): boolean {
    const map = shownMap(world);
    const first = draft[0];
    if (!first || !map) return false;
    const corner: Vec3 = [first[0], Math.max(heightAt(map, first[0], first[1]), 0), first[1]];
    const screen = projectToScreen(world, world.resource(RtsCamera).camera, corner);
    return screen !== null && Math.hypot(screen[0] - x, screen[1] - y) <= CLOSE_RADIUS;
}

/** Height of a marker post at a point, so it stays visible as the camera zooms out. */
export function postSize(world: World): number {
    return Math.max(1.2, world.resource(RtsCamera).shownDistance / 60);
}

/**
 * A line draped over the terrain, lifted slightly off it. Sampled about twice per heightmap cell close up, and
 * more coarsely further off, so that the outlines of hundreds of fields stay cheap.
 */
export function drapedLine(world: World, map: Heightmap, a: Point2, b: Point2, color: number, width: number): void {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const middle: Point2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // The ground in between may be higher or lower.
    if (!mayBeSeen(world, middle[0], heightAt(map, ...middle), middle[1], length / 2 + 10)) return;
    const camera = world.resource(RtsCamera);
    const eye = world.storage(Transform).translation;
    const away = Math.hypot(
        eye.x.get(camera.camera) - (a[0] + b[0]) / 2,
        eye.y.get(camera.camera),
        eye.z.get(camera.camera) - (a[1] + b[1]) / 2,
    );
    const nearest = Math.max(0, away - length / 2);
    const step = Math.max(1, map.settings.size / (RESOLUTION - 1) / 2, nearest / 150);
    const steps = Math.max(1, Math.ceil(length / step));
    const lift = 0.15 + nearest * 0.0008;
    let px = a[0];
    let pz = a[1];
    let py = Math.max(heightAt(map, px, pz), 0) + lift;
    for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const x = a[0] + (b[0] - a[0]) * t;
        const z = a[1] + (b[1] - a[1]) * t;
        const y = Math.max(heightAt(map, x, z), 0) + lift;
        drawLine(world, [px, py, pz], [x, y, z], color, { width, depthBias: -0.02 });
        px = x;
        py = y;
        pz = z;
    }
}

export function post(world: World, map: Heightmap, p: Point2, color: number, height: number, width: number): void {
    const y = Math.max(heightAt(map, p[0], p[1]), 0);
    drawLine(world, [p[0], y, p[1]], [p[0], y + height, p[1]], color, { width, depthBias: -0.02 });
}

/** Show an outline being drawn, with the next edge following the cursor. */
export function drawDraft(world: World, map: Heightmap, draft: readonly Point2[], cursor: Vec3 | null): void {
    const height = postSize(world);
    for (let i = 0; i + 1 < draft.length; i++) drapedLine(world, map, draft[i]!, draft[i + 1]!, 0xffffff, 3);
    for (const [i, p] of draft.entries()) post(world, map, p, i === 0 ? 0x9be37a : 0xffffff, height, 3);
    const last = draft[draft.length - 1];
    if (!cursor) return;
    const at: Point2 = [cursor[0], cursor[2]];
    post(world, map, at, 0xf2c14e, height * 0.6, 2);
    if (last) drapedLine(world, map, last, at, 0xf2c14e, 2);
    if (draft.length >= 2) drapedLine(world, map, at, draft[0]!, 0x8a8170, 1);
}

/** The nearest of `corners` within reach of a ground point; the reach grows as the camera zooms out. */
export function nearestCorner(world: World, x: number, z: number, corners: Iterable<Point2>): Point2 | null {
    let best: Point2 | null = null;
    let reach = Math.max(1, world.resource(RtsCamera).shownDistance / 70);
    for (const corner of corners) {
        const distance = Math.hypot(corner[0] - x, corner[1] - z);
        if (distance > reach) continue;
        best = corner;
        reach = distance;
    }
    return best;
}
