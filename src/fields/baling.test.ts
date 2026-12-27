import { expect, test } from "bun:test";
import { followRows, type Lane, planLanes, resized } from "./field-work";
import type { Point2 } from "./geometry";

const field: Point2[] = [[-50, -30], [50, -30], [40, 30], [-50, 30]];
const header = { workWidth: 10, reach: 14 };
const rows = planLanes(field, [-60, -30], header, 0.75).map((lane) => resized(lane, -header.reach / 2));
const length = ({ start, end }: Lane) => Math.hypot(end[0] - start[0], end[1] - start[1]);

test("a baler drives the combine's own lanes, each once, and turns round between them", () => {
    for (const start of [[-60, -40], [70, 40], [70, -40]] as Point2[]) {
        const lanes = followRows(rows, start, 6);
        expect(lanes).toHaveLength(rows.length);
        expect(new Set(lanes.map((l) => l.across))).toEqual(new Set(rows.map((l) => l.across)));
        // Side by side in order, whoever cut them first.
        const across = lanes.map((l) => l.across);
        expect([[...across].sort((a, b) => a - b), [...across].sort((a, b) => b - a)]).toContainEqual(across);
        for (const [i, lane] of lanes.entries()) {
            expect(length(lane)).toBeCloseTo(length(rows.find((r) => r.across === lane.across)!) + 6, 6);
            const next = lanes[i + 1];
            if (next) expect(Math.hypot(next.start[0] - lane.end[0], next.start[1] - lane.end[1])).toBeLessThan(20);
        }
        // It starts at the end nearest to where it comes from.
        const far = (p: Point2) => Math.hypot(p[0] - start[0], p[1] - start[1]);
        expect(far(lanes[0]!.start)).toBeLessThan(far(lanes[0]!.end));
        expect(far(lanes[0]!.start)).toBeLessThan(far(lanes.at(-1)!.start));
    }
    expect(followRows([], [0, 0], 6)).toEqual([]);
});

test("rows from several combines, in any order, make one round", () => {
    const mixed = [...rows.slice(3), ...rows.slice(0, 3).reverse()];
    expect(followRows(mixed, [-60, -40], 6)).toEqual(followRows(rows, [-60, -40], 6));
});
