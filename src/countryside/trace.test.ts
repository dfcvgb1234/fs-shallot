import { expect, test } from "bun:test";
import { bounds, type Point2, polygonArea } from "../fields/geometry";
import { Raster, tidy } from "./trace";

const slanted: Point2[] = [[3, 1], [103, 21], [83, 121], [-17, 101]];
/** Numbers that say how far inside an outline each sample is. */
function depths(points: Point2[]): Raster {
    const raster = Raster.around(bounds(points), 4);
    raster.fill(points, 20, -20);
    points.forEach((a, i) => raster.near(a, points[(i + 1) % points.length]!, 20, (k, d) => (raster.values[k] = Math.sign(raster.values[k]!) * Math.min(Math.abs(raster.values[k]!), d))));
    return raster;
}

test("an outline comes back from its raster with its own corners", () => {
    const { outer, holes } = depths(slanted).trace();
    expect([outer.length, holes.length]).toEqual([1, 0]);
    const back = tidy(outer[0]!, 0.5, 4);
    expect(back).toHaveLength(4);
    for (const [x, z] of slanted) expect(Math.min(...back.map((p) => Math.hypot(p[0] - x, p[1] - z)))).toBeLessThan(0.6);
});

test("ground in two parts is traced as two, and a pond in it as a hole", () => {
    const raster = depths(slanted);
    for (let k = 0; k < raster.values.length; k++) {
        const [x, z] = [raster.x(k % raster.across), raster.z(Math.floor(k / raster.across))];
        raster.values[k] = Math.min(raster.values[k]!, Math.abs(z - 80) - 5, Math.hypot(x - 45, z - 35) - 12);
    }
    const { outer, holes } = raster.trace();
    expect([outer.length, holes.length]).toEqual([2, 1]);
    expect(polygonArea(holes[0]!)).toBeCloseTo(Math.PI * 144, -2);
    const away = raster.distances((k) => raster.values[k]! <= 0);
    expect(Math.max(...away)).toBeGreaterThan(20);
    expect(away[0]).toBe(0);
});
