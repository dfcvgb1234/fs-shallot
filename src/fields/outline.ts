import type { Vec3 } from "../picking";
import { type Point2, polygonArea, selfIntersects } from "./geometry";

/** An outline whose corners are clicked one by one, shared by fields and ground areas. */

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

/** Area of an outline being drawn, closed through the cursor. */
export function outlineArea(draft: readonly Point2[], cursor: Vec3 | null): number {
    const points = cursor ? [...draft, [cursor[0], cursor[2]] as Point2] : draft;
    return points.length >= 3 ? polygonArea(points) : 0;
}
