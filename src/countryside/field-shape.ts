import { bounds, type Point2, pointInPolygon, polygonArea, selfIntersects } from "../fields/geometry";
import { FARMABLE_SLOPE } from "../fields/stats";
import { closestOnPolygon } from "../roads/graph";
import { type Heightmap, heightAt, RESOLUTION } from "../terrain/generate";
import { slopeAt } from "../terrain/soil";
import { largest, Raster, tidy } from "./trace";

/** Meters between the points a field's outline is worked out on, and how far it may be simplified off it. */
const [CELL, TOLERANCE] = [5, 1.8];
/** Meters a field keeps from the edge of its land, and from water. */
const [HEADLAND, BANK] = [5, 8];
/** Narrowest part of a field, meters: a strip thinner than that isn't worth turning a drill in. */
const NARROWEST = 28;
/** Half the width a steep patch has to have for a field to go round it. */
const PATCH = 16;
/** Smallest field, and the largest spot in one that is too steep for a crop, m². */
const [LEAST, SPOT] = [20_000, 2500];
const MAX_RISE = Math.tan((FARMABLE_SLOPE * Math.PI) / 180);

/** The ground above zero that hangs together with a sample. */
function connected({ across, values }: Raster, from: number, taken: Uint8Array): number[] {
    const found = [from];
    taken[from] = 1;
    for (let n = 0; n < found.length; n++)
        for (const step of [1, -1, across, -across]) {
            const k = found[n]! + step;
            if (taken[k] || !(values[k]! > 0)) continue;
            taken[k] = 1;
            found.push(k);
        }
    return found;
}

/**
 * The outline of the field a piece of land has room for: the largest stretch of it that is dry and gentle, along its
 * edges where they are straight and along the bank where there is water. Null where that is too small for one.
 */
export function fieldShape(map: Heightmap, land: readonly Point2[]): Point2[] | null {
    const { size, beachHeight, rockLine } = map.settings;
    const raster = Raster.around(bounds(land), CELL);
    const { values, across } = raster;
    const cap = NARROWEST;
    raster.fill(land, cap, -cap);
    land.forEach((a, i) =>
        raster.near(a, land[(i + 1) % land.length]!, cap, (k, distance) => {
            if (Math.abs(values[k]!) > distance) values[k] = Math.sign(values[k]!) * distance;
        }),
    );
    const step = size / (RESOLUTION - 1);
    const sample = (v: number) => Math.max(0, Math.min(RESOLUTION - 1, Math.round((v + size / 2) / step)));
    const heights = values.map((_, k) => heightAt(map, raster.x(k % across), raster.z(Math.floor(k / across))));
    const steep = values.map((_, k) => Number(slopeAt(map, sample(raster.z(Math.floor(k / across))) * RESOLUTION + sample(raster.x(k % across))) >= MAX_RISE));
    const wet = raster.distances((k) => heights[k]! <= 0);
    // A steep patch only counts where it is wide: a field goes over a bump or two.
    const gentle = raster.distances((k) => steep[k] === 0);
    const slopes = raster.distances((k) => gentle[k]! > PATCH);
    const barren = raster.distances((k) => heights[k]! <= beachHeight || heights[k]! >= rockLine);
    const wild = new Raster(raster.x0, raster.z0, across, raster.down, CELL);
    // Both sides of the edge, so that evening it out leaves it where it is.
    const no = wild.values.map((_, k) => Number(barren[k] === 0 || slopes[k]! < PATCH));
    const [away, into] = [raster.distances((k) => no[k] === 1), raster.distances((k) => no[k] === 0)];
    wild.values.forEach((_, k) => (wild.values[k] = Math.min(cap, away[k]!) - Math.min(cap, into[k]!)));
    wild.smooth(10);
    for (let k = 0; k < values.length; k++) values[k] = Math.min(values[k]! - HEADLAND, wet[k]! - BANK, wild.values[k]! - CELL / 2);

    for (let tries = 0; tries < 8; tries++) {
        // Only what is wide enough, with its corners: what lies near the middle of a wide part.
        const taken = new Uint8Array(values.length);
        const reach = NARROWEST / 2;
        const core = new Raster(raster.x0, raster.z0, across, raster.down, CELL);
        const edge = raster.distances((k) => !(values[k]! > 0));
        for (let k = 0; k < values.length; k++) core.values[k] = edge[k]! - reach;
        let best: number[] = [];
        for (let k = 0; k < values.length; k++) {
            if (taken[k] || core.values[k]! <= 0) continue;
            const part = connected(core, k, taken);
            if (part.length > best.length) best = part;
        }
        if (!best.length) return null;
        const wide = new Set(best);
        const off = raster.distances((k) => wide.has(k));
        core.values.forEach((_, k) => (core.values[k] = Math.min(values[k]!, reach * 1.6 - off[k]!)));
        const { outer, holes } = core.trace();
        const outline = largest(outer);
        if (!outline || polygonArea(outline) < LEAST) return null;
        // A pond, or a hill too large to drive round, is no part of a field: it ends beside it.
        const hole = holes.find((h) => polygonArea(h) > SPOT || wetIn(heights, raster, h));
        if (!hole) {
            const points = tidy(outline, TOLERANCE, CELL, (p) => pointInPolygon(...p, land) && closestOnPolygon(...p, land).distance > HEADLAND - TOLERANCE).map(([x, z]): Point2 => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]);
            return selfIntersects(points) ? null : points;
        }
        const [x0, z0, x1, z1] = bounds(hole);
        const sides: ((x: number, z: number) => number)[] = [(x) => x0 - x, (x) => x - x1, (_, z) => z0 - z, (_, z) => z - z1];
        const kept = sides.map((side) => core.values.reduce((sum, v, k) => sum + Number(v > 0 && side(raster.x(k % across), raster.z(Math.floor(k / across))) > 0), 0));
        const side = sides[kept.indexOf(Math.max(...kept))]!;
        for (let k = 0; k < values.length; k++) values[k] = Math.min(values[k]!, side(raster.x(k % across), raster.z(Math.floor(k / across))));
    }
    return null;
}

/** Whether there is water in a hole. */
function wetIn(heights: Float32Array, raster: Raster, hole: readonly Point2[]): boolean {
    const inside = new Raster(raster.x0, raster.z0, raster.across, raster.down, raster.cell);
    inside.fill(hole, 1, 0);
    return inside.values.some((v, k) => v > 0 && heights[k]! <= 0);
}
