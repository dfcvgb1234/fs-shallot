import { expect, test } from "bun:test";
import type { Point2 } from "../fields/geometry";
import type { Bale } from ".";
import { baleRows } from "./rows";

const bale = (x: number, z: number, heading: number): Bale => ({ kind: "medium", good: "straw", at: [x, z], heading });
const passing = { reach: [2, 2.5] as Point2, ahead: 6 };

test("bales dropped along lanes make rows, driven the way they were dropped", () => {
    const rows = baleRows([bale(0, 5, 0.1), bale(0.1, 25, 0), bale(-0.1, 45, 0), bale(5, 40, Math.PI), bale(5, 10, Math.PI + 0.05), bale(10, 20, 0)], passing);
    expect(rows.map((r) => r.bales.length)).toEqual([3, 2, 1]);
    // The first of each may lie a little askew after the turn: the row goes by the line through them.
    expect(rows[0]!.heading).toBeCloseTo(0, 1);
    expect(Math.abs(rows[1]!.heading)).toBeCloseTo(Math.PI, 6);
    // The tractor keeps to the right of them, so they are on the trailer's left, where the arm is.
    expect(rows[0]!.end[0]).toBeCloseTo(-2.1, 0);
    expect(rows[1]!.end[0]).toBeCloseTo(7, 6);
    // The arm comes past the last one before the end.
    expect(rows[1]!.end[1]).toBeLessThan(10 - 6 + 2.5);
    expect(rows[1]!.start[1]).toBeGreaterThan(40);
});

test("one that was dropped late in a row is still picked up on the way", () => {
    const [row] = baleRows([bale(0, 5, 0), bale(0, 45, 0), bale(0, 25, 0)], passing);
    expect(row!.bales.map((b) => b.at[1])).toEqual([5, 25, 45]);
    expect(baleRows([], passing)).toEqual([]);
});
