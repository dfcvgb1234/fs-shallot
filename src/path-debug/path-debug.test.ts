import { expect, test } from "bun:test";
import { GrainTruck } from "../vehicles";
import { pathSteps } from ".";

test("a path's steps say what is ahead, joining waypoints in a row that are for the same thing", () => {
    const truck = new GrainTruck();
    truck.place([0, 0], 0);
    truck.drive([
        { x: 0, z: 10, why: "Follow" },
        { x: 0, z: 20, why: "Follow" },
        { x: 0, z: 30, why: "Follow" },
        { x: 0, z: 40, why: "Follow" },
        { x: 0, z: 50, maxSpeed: 3, why: "Leave" },
        { x: 0, z: 45, reverse: true, why: "Back" },
        { x: 0, z: 40, reverse: true },
    ]);
    truck.stopAt = 3;
    const brief = () => pathSteps(truck).map((s) => [s.first, s.last, s.why, Math.round(s.distance), s.stop]);
    // The one it drives to stands alone, and a stop ends a run.
    expect(brief()).toEqual([
        [1, 1, "Follow", 10, false],
        [2, 3, "Follow", 30, true],
        [4, 4, "Follow", 40, false],
        [5, 5, "Leave", 50, false],
        [6, 6, "Back", 55, false],
        [7, 7, "Waypoint", 60, false],
    ]);
    expect(pathSteps(truck).map((s) => s.reverse)).toEqual([false, false, false, false, true, true]);
    expect(pathSteps(truck)[4]!.speed).toBeCloseTo(2);
    // What is behind it drops off the list.
    truck.stopAt = null;
    while (truck.target < 4) truck.advance(0.1);
    expect(brief()[0]![0]).toBe(5);
    while (truck.moving) truck.advance(0.1);
    expect(pathSteps(truck)).toEqual([]);
});
