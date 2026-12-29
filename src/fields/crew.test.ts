import { expect, test } from "bun:test";
import { CombineHarvester } from "../vehicles";
import { findSplit, type Machine, type Share, crewStatus } from "./crew";
import { type Cutter, EDGE_MARGIN, type Lane, laneMeters, planLanes } from "./field-work";
import { type Point2, pointInPolygon } from "./geometry";

const SHAPES: Record<string, Point2[]> = {
    square: [[-60, -40], [50, -50], [60, 40], [-50, 50]],
    long: [[0, 0], [240, 20], [236, 80], [-4, 60]],
    triangle: [[0, 0], [120, 0], [20, 90]],
    ell: [[0, 0], [100, 0], [100, 30], [30, 30], [30, 100], [0, 100]],
};

/** A machine `workWidth` wide that stands at a point, with all it needs. */
const machineAt = (from: Point2, workWidth: number): Machine => ({
    vehicle: new CombineHarvester().place(from),
    cutter: { workWidth, reach: 9 },
    berth: null!,
    fetching: false,
    from,
});

/** Lane work in progress: `target` is the waypoint it drives to, two to a lane, with nothing before the field. */
function shareOf({ vehicle, cutter, berth }: Machine, lanes: Lane[], target = 0, whole = laneMeters(lanes) * cutter.workWidth): Share {
    vehicle.path = lanes.flatMap(({ start, end }) => [{ x: start[0], z: start[1] }, { x: end[0], z: end[1], working: true }]);
    vehicle.target = target;
    const worked = laneMeters(lanes.slice(0, Math.floor(target / 2)));
    return { field: 1, vehicle, cutter, berth, lanes, joined: false, stage: "working", workFrom: 0, workTo: 2 * lanes.length, total: laneMeters(lanes), worked, whole };
}

/** Whether a point is worked by a machine going over some lanes. */
const covers = (lanes: readonly Lane[], { workWidth, reach }: Cutter, x: number, z: number) =>
    lanes.some(({ start: [ax, az], end: [bx, bz] }) => {
        const length = Math.hypot(bx - ax, bz - az);
        const [hx, hz] = [(bx - ax) / length, (bz - az) / length];
        const along = (x - ax) * hx + (z - az) * hz;
        return along >= -reach / 2 && along <= length + reach / 2 && Math.abs((x - ax) * hz - (z - az) * hx) <= workWidth / 2 + 1e-9;
    });

for (const [name, points] of Object.entries(SHAPES))
    for (const widths of [[5, 5], [5, 9.3], [12.2, 4.5], [5, 5, 9.3], [9.3, 4.5, 6]])
        for (const target of [0, 5])
            test(`machines ${widths.join(", ")} m wide cover a ${name} field between them, ${target ? "joining on the way" : "from the start"}`, () => {
                const [first, ...others] = widths.map((width, i) => machineAt([-20 * i, -70], width)) as [Machine, ...Machine[]];
                const all = planLanes(points, first.from, first.cutter, EDGE_MARGIN);
                const crew = [shareOf(first, all, target)];
                for (const other of others) {
                    const split = findSplit(crew, other);
                    // A small field is soon done by those who are there.
                    if (!split) continue;
                    const { share, keep, strip } = split;
                    // What it is in now stays its own.
                    expect(2 * keep).toBeGreaterThan(share.vehicle.target);
                    const kept = share.lanes.slice(0, keep);
                    crew[crew.indexOf(share)] = shareOf({ ...share, berth: first.berth, fetching: false, from: share.vehicle.position }, kept, share.vehicle.target, share.whole);
                    crew.push(shareOf(other, planLanes(points, other.from, other.cutter, EDGE_MARGIN, strip), 0, share.whole));
                }
                expect(crew.length).toBeGreaterThan(1);
                expect(crew[0]!.lanes).toEqual(all.slice(0, crew[0]!.lanes.length));
                const xs = points.map((p) => p[0]);
                const zs = points.map((p) => p[1]);
                let missed = 0;
                for (let x = Math.min(...xs); x <= Math.max(...xs); x += 0.9)
                    for (let z = Math.min(...zs); z <= Math.max(...zs); z += 0.9)
                        if (pointInPolygon(x, z, points) && !crew.some((share) => covers(share.lanes, share.cutter, x, z))) missed++;
                expect(missed).toBe(0);
            });

test("a wider machine gets more of the field", () => {
    const points = SHAPES.long!;
    const first = machineAt([0, 0], 5);
    const crew = [shareOf(first, planLanes(points, first.from, first.cutter, EDGE_MARGIN))];
    const taken = (width: number) => {
        const { strip } = findSplit(crew, machineAt([0, 0], width))!;
        return Math.abs(strip.to - strip.from);
    };
    expect(taken(12)).toBeGreaterThan(taken(5) * 1.2);
});

test("nobody joins for the last lane, from too far away, or for less than it should save", () => {
    const points = SHAPES.square!;
    const first = machineAt([-60, -40], 5);
    const lanes = planLanes(points, first.from, first.cutter, EDGE_MARGIN);
    const near = machineAt([-60, -40], 5);
    expect(findSplit([shareOf(first, lanes, 2 * lanes.length - 1)], near)).toBeNull();
    const crew = [shareOf(first, lanes)];
    expect(findSplit(crew, near)).not.toBeNull();
    expect(findSplit(crew, near, 10_000)).toBeNull();
    expect(findSplit(crew, machineAt([20_000, 0], 5))).toBeNull();
});

test("a crew's progress is that of the whole field, whoever has gone home", () => {
    const first = machineAt([0, 0], 5);
    const lanes = planLanes(SHAPES.square!, first.from, first.cutter, EDGE_MARGIN);
    const whole = laneMeters(lanes) * 5;
    const half = Math.floor(lanes.length / 2);
    const busy = shareOf(first, lanes.slice(0, half), 0, whole);
    const other = machineAt([0, 0], 5);
    const done = shareOf(other, lanes.slice(half), 2 * (lanes.length - half), whole);
    expect(crewStatus([busy, done])!.state).toBe("working");
    expect(crewStatus([busy, done])!.progress).toBeCloseTo(0.5, 1);
    expect(crewStatus([busy])!.progress).toBeCloseTo(crewStatus([busy, done])!.progress, 6);
    expect(crewStatus([done])).toEqual({ state: "returning", progress: 1 });
    expect(crewStatus([])).toBeNull();
});
