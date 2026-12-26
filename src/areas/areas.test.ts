import { expect, test } from "bun:test";
import { addOutlineCorner, type Outline, outlineProblem } from "../fields/outline";
import type { Point2 } from "../fields/geometry";
import { bounds } from "../fields/geometry";
import { decodeRoad, PagedGrid, SURFACES } from "../terrain/ground";
import { drawAreas, type Surfaced, surfaceAt } from "./surface";

const grid = () => {
    const g = new PagedGrid<Uint8Array<ArrayBuffer>>("areas", Uint8Array, "rgba8unorm", 4, 255);
    g.reset(1024);
    return g;
};
const rect = (x0: number, z0: number, x1: number, z1: number): Point2[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
const whole: [number, number, number, number] = [-512, -512, 512, 512];
const distance = (g: ReturnType<typeof grid>, x: number, z: number, surface: (typeof SURFACES)[number]) =>
    decodeRoad(g.get(g.cell(x), g.cell(z), SURFACES.indexOf(surface)));

test("an area stores the distance to its edge, also where that is slanted", () => {
    const g = grid();
    // A square turned 45°, reaching 100 m from the origin: its edges are the lines |x| + |z| = 100.
    drawAreas(g, [{ surface: "asphalt", points: [[100, 0], [0, 100], [-100, 0], [0, -100]] }], whole);
    for (const [x, z] of [[50.5, 48.5], [51.5, 50.5], [-20.5, 78.5], [30.5, -71.5]] as const) {
        const exact = (Math.abs(x) + Math.abs(z) - 100) / Math.SQRT2;
        expect(Math.abs(distance(g, x, z, "asphalt") - exact)).toBeLessThan(0.06);
    }
    expect(surfaceAt(g, 0, 0)).toBe("asphalt");
    expect(surfaceAt(g, 70, 70)).toBeNull();
    // Nothing is stored for ground out of reach.
    expect(g.pageAt(0, 0)).toBeUndefined();
});

test("a later area takes the ground from those under it, and gives it back when deleted", () => {
    const g = grid();
    const yard: Surfaced = { surface: "gravel", points: rect(-40, -40, 40, 40) };
    const lawn: Surfaced = { surface: "grass", points: rect(-10, -10, 10, 10) };
    drawAreas(g, [yard, lawn], whole);
    expect(surfaceAt(g, 0, 0)).toBe("grass");
    expect(surfaceAt(g, 20, 0)).toBe("gravel");
    // Where they meet, one starts where the other ends.
    expect(distance(g, 10.5, 0.5, "grass") + distance(g, 10.5, 0.5, "gravel")).toBeCloseTo(0, 1);
    drawAreas(g, [yard], bounds(lawn.points));
    expect(surfaceAt(g, 0, 0)).toBe("gravel");
    const alone = grid();
    drawAreas(alone, [yard], whole);
    for (const [key, page] of alone.pages) expect(g.pages.get(key)!.data).toEqual(page.data);
    drawAreas(g, [], bounds(yard.points));
    expect(g.pages.size).toBe(0);
});

test("two areas of one surface that share an edge leave no seam", () => {
    const g = grid();
    drawAreas(g, [{ surface: "asphalt", points: rect(-30, -20, 0, 20) }, { surface: "asphalt", points: rect(0, -20, 30, 20) }], whole);
    for (const x of [-1.5, -0.5, 0.5, 1.5]) expect(distance(g, x, 0.5, "asphalt")).toBeLessThan(-0.3);
    // Melting them together doesn't move their outer edges.
    expect(distance(g, 30.5, 0.5, "asphalt")).toBeCloseTo(0.5, 1);
});

test("an outline refuses corners that cross it, and says why it can't close", () => {
    const outline: Outline = { draft: [], message: "", lastClick: { time: -1, x: 0, y: 0 } };
    for (const [x, z] of [[0, 0], [10, 0], [10, 10]] as const) expect(addOutlineCorner(outline, x, z)).toBe(true);
    expect(addOutlineCorner(outline, 5, -5)).toBe(false);
    expect(outline.message).toContain("cross");
    expect(outline.draft).toHaveLength(3);
    expect(outlineProblem(outline.draft, "An area", 4)).toBe("");
    expect(outlineProblem(outline.draft.slice(0, 2), "An area", 4)).toBe("An area needs at least 3 corners");
    expect(outlineProblem([[0, 0], [1, 0], [1, 1]], "An area", 4)).toBe("Too small: an area needs at least 4 m²");
});
