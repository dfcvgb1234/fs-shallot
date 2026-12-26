import { expect, test } from "bun:test";
import type { Point2 } from "../fields/geometry";
import { Silo, VehicleBarn } from ".";
import { avoidBuildings } from "./avoid";

const barn = new VehicleBarn();
barn.position = [20, 0];
barn.heading = 0.5;
const silo = new Silo();
silo.position = [50, 10];

test("paths go round buildings, and are left alone where nothing is in the way", () => {
    for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const from: Point2 = [35 + Math.sin(a) * 80, 5 + Math.cos(a) * 80];
        const to: Point2 = [35 - Math.sin(a + 0.2) * 80, 5 - Math.cos(a + 0.2) * 80];
        const path = avoidBuildings([barn, silo], from, [{ x: to[0], z: to[1], maxSpeed: 4 }]);
        expect(path[path.length - 1]).toEqual({ x: to[0], z: to[1], maxSpeed: 4 });
        let [x, z] = from;
        let total = 0;
        for (const point of path) {
            for (let t = 0; t <= 1; t += 0.01) {
                const at: Point2 = [x + (point.x - x) * t, z + (point.z - z) * t];
                expect(barn.contains(...at, 3.4) || silo.contains(...at, 3.4)).toBe(false);
            }
            total += Math.hypot(point.x - x, point.z - z);
            [x, z] = [point.x, point.z];
        }
        expect(total).toBeLessThan(160 * 1.5);
    }
    const clear = [{ x: 100, z: 60 }, { x: 0, z: 60 }];
    expect(avoidBuildings([barn, silo], [100, -60], clear)).toEqual(clear);
});

test("leaving and entering a bay are left as they are", () => {
    const bay = barn.bayPose(0).at;
    const out = barn.leaveBay(0, 8.6);
    expect(avoidBuildings([barn, silo], bay, out)).toEqual(out);
    const apron: Point2 = [out[0]!.x, out[0]!.z];
    const back = barn.enterBay(0, 8.6);
    expect(avoidBuildings([barn, silo], apron, back)).toEqual(back);
});
