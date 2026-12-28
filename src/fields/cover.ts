import { type Heightmap, RESOLUTION, SEA_LEVEL } from "../terrain/generate";
import { CROP, CUT, FIELD_ID, PAGE, type PagedGrid } from "../terrain/ground";
import { bounds, type Point2, rowSpans } from "./geometry";
import { FARMABLE_SLOPE } from "./stats";
import type { Field } from "./index";

type Cover = PagedGrid<Uint16Array<ArrayBuffer>>;

const MAX_RISE = Math.tan((FARMABLE_SLOPE * Math.PI) / 180);

/** Whether a crop grows at a ground point: above the beach, below the rock line, and gentle enough to farm. */
export function cropGrows(map: Heightmap, x: number, z: number): boolean {
    const n = RESOLUTION;
    const { size, beachHeight, rockLine } = map.settings;
    const cell = size / (n - 1);
    const fu = (x / size + 0.5) * (n - 1);
    const fv = (z / size + 0.5) * (n - 1);
    const i = Math.max(0, Math.min(n - 2, Math.floor(fu)));
    const j = Math.max(0, Math.min(n - 2, Math.floor(fv)));
    const tx = fu - i;
    const tz = fv - j;
    const k = j * n + i;
    const h = map.heights;
    const b = h[k + 1]!;
    const c = h[k + n]!;
    // The triangle of the ground under the point (see heightAt) gives both its height and its slope.
    let y: number;
    let dx: number;
    let dz: number;
    if (tx + tz <= 1) {
        const a = h[k]!;
        dx = b - a;
        dz = c - a;
        y = a + dx * tx + dz * tz;
    } else {
        const e = h[k + n + 1]!;
        dx = e - c;
        dz = e - b;
        y = e - dx * (1 - tx) - dz * (1 - tz);
    }
    return y >= SEA_LEVEL + beachHeight && y <= SEA_LEVEL + rockLine && Math.hypot(dx, dz) / cell <= MAX_RISE;
}

/** The bits a bare cell of a field has: a seedbed is told from other bare soil by CUT without CROP. */
export const bareCell = ({ id, crop, soil }: Pick<Field, "id" | "crop" | "soil">): number => id | (!crop && soil === "fine" ? CUT : 0);

/**
 * Write a field's cells into the cover grid, sown with its crop where that grows; anything cut there is
 * standing again. `where` says which cells it may take: any ("all", so a later field covers an earlier one),
 * those no field has ("free"), or only its own ("own", after a change of crop).
 */
export function coverField(cover: Cover, field: Field, map: Heightmap, where: "all" | "free" | "own" = "all"): void {
    const [, minZ, , maxZ] = bounds(field.points);
    const last = cover.size - 1;
    const j0 = Math.max(0, cover.cell(minZ));
    const j1 = Math.min(last, cover.cell(maxZ));
    // What a drill has sown is only where it has driven.
    const sown = field.crop !== null && !field.growth?.drilled;
    const bare = bareCell(field);
    for (let j = j0; j <= j1; j++) {
        const z = cover.center(j);
        for (const [x0, x1] of rowSpans(field.points, z)) {
            // Cells whose centers lie in [x0, x1).
            const from = Math.max(0, Math.ceil(x0 + cover.size / 2 - 0.5));
            const to = Math.min(last, Math.ceil(x1 + cover.size / 2 - 0.5) - 1);
            for (let i = from; i <= to; ) {
                const page = where === "own" ? cover.pageAt(i >> 6, j >> 6) : cover.ensure(i >> 6, j >> 6);
                const end = Math.min(to, i | (PAGE - 1));
                if (page) {
                    const row = (j & (PAGE - 1)) * PAGE;
                    cover.touch(page, i & (PAGE - 1), j & (PAGE - 1), end & (PAGE - 1), j & (PAGE - 1));
                    for (let c = i; c <= end; c++) {
                        const at = row + (c & (PAGE - 1));
                        const id = page.data[at]! & FIELD_ID;
                        if (where === "own" ? id !== field.id : where === "free" && id !== 0) continue;
                        page.data[at] = bare | (sown && cropGrows(map, cover.center(c), z) ? CROP : 0);
                    }
                }
                i = end + 1;
            }
        }
    }
}

/**
 * After the ground inside `area` (x0, z0, x1, z1 in meters) was edited: a planted field's crop grows on the cells
 * there that now suit it (unless a drill sowed it: nothing was sown there) and goes from those that don't.
 * Cells already cut stay cut.
 */
export function regrowField(cover: Cover, field: Field, map: Heightmap, area: readonly [number, number, number, number]): void {
    const [x0, z0, x1, z1] = bounds(field.points);
    const last = cover.size - 1;
    const cell = (v: number) => Math.max(0, Math.min(last, cover.cell(v)));
    if (area[0] > x1 || area[2] < x0 || area[1] > z1 || area[3] < z0) return;
    const [i0, i1] = [cell(Math.max(x0, area[0])), cell(Math.min(x1, area[2]))];
    const [j0, j1] = [cell(Math.max(z0, area[1])), cell(Math.min(z1, area[3]))];
    for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
            const page = cover.pageAt(i >> 6, j >> 6);
            if (!page) {
                i |= PAGE - 1;
                continue;
            }
            const [x, z] = [i & (PAGE - 1), j & (PAGE - 1)];
            const value = page.data[z * PAGE + x]!;
            if ((value & FIELD_ID) !== field.id || value & CUT) continue;
            const grows = (value & CROP) !== 0 || !field.growth?.drilled;
            const next = field.id | (grows && cropGrows(map, cover.center(i), cover.center(j)) ? CROP : 0);
            if (next === value) continue;
            page.data[z * PAGE + x] = next;
            cover.touch(page, x, z, x, z);
        }
}

/** Visit the pages a field's outline can touch. */
export function pagesOf(cover: Cover, points: readonly Point2[]): NonNullable<ReturnType<Cover["pageAt"]>>[] {
    const [minX, minZ, maxX, maxZ] = bounds(points);
    const last = cover.size - 1;
    const index = (v: number) => Math.max(0, Math.min(last, cover.cell(v))) >> 6;
    const out = [];
    for (let pz = index(minZ); pz <= index(maxZ); pz++)
        for (let px = index(minX); px <= index(maxX); px++) {
            const page = cover.pageAt(px, pz);
            if (page) out.push(page);
        }
    return out;
}

/** Give each cell of a field a new value, in the pages where that changes any. */
export function changeCells(cover: Cover, { id, points }: Pick<Field, "id" | "points">, change: (value: number) => number): void {
    for (const page of pagesOf(cover, points)) {
        let changed = false;
        for (const [k, value] of page.data.entries()) {
            if ((value & FIELD_ID) !== id || change(value) === value) continue;
            page.data[k] = change(value);
            changed = true;
        }
        if (changed) cover.touch(page);
    }
}

/** Take a field off the grid, dropping pages nothing is left on. */
export function uncoverField(cover: Cover, id: number, points: readonly Point2[]): void {
    for (const page of pagesOf(cover, points)) {
        let left = false;
        let changed = false;
        for (let k = 0; k < page.data.length; k++) {
            if ((page.data[k]! & FIELD_ID) === id) {
                page.data[k] = 0;
                changed = true;
            } else if (page.data[k] !== 0) left = true;
        }
        if (!left) cover.remove(page);
        else if (changed) cover.touch(page);
    }
}

/** Cells of a field with a given bit set, and all its cells. For progress and tests. */
export function countCells(cover: Cover, field: Pick<Field, "id" | "points">, bit: number): { set: number; total: number } {
    let set = 0;
    let total = 0;
    for (const page of pagesOf(cover, field.points))
        for (const value of page.data) {
            if ((value & FIELD_ID) !== field.id) continue;
            total++;
            if (value & bit) set++;
        }
    return { set, total };
}
