import { afterAll, beforeAll, expect, test } from "bun:test";
import { createSim, type Sim } from "../sim/testing";
import { addStructure, type Structure, Structures } from "../structures";
import { DraperHeader, GrainHeader, type Harvester, type Header, LargeCombine, MediumCombine } from "../vehicles";
import { angleDelta } from "../vehicles/rig";
import { type Departure, lanesFor } from "./field-work";
import { type Point2, pointInPolygon } from "./geometry";
import { backToWagon, leaveWagon, overField, pullAway, roundToHeader, roundToHitch, towTo, type WagonStand, wagonSpot } from "./wagon-stand";
import type { Field } from ".";

let sim: Sim;
let field: Field;
beforeAll(async () => {
    sim = await createSim();
    field = sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]]);
});
afterAll(() => sim.dispose());

const pairs = (): [Harvester, Header][] => [
    [new MediumCombine(), new GrainHeader()],
    [new LargeCombine(), new DraperHeader()],
];
const spotFor = ([combine, header]: [Harvester, Header], from: Point2, others: Point2[] = []): WagonStand => {
    const lanes = lanesFor(sim.world, field, combine, { workWidth: header.cuttingWidth, reach: combine.reachWith(header) }, from);
    return wagonSpot(sim.world, field, combine, header, lanes, from, others);
};
const apart = (a: Point2, b: Point2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const under = (stand: WagonStand) => [-1, 0, 1].map((e): Point2 => [stand.at[0] + Math.sin(stand.heading) * e * 6, stand.at[1] + Math.cos(stand.heading) * e * 6]);

test("a wagon stands beside the field, clear of buildings and of the wagons that are there", () => {
    const near = spotFor(pairs()[1]!, [-150, -80]);
    for (const p of under(near)) expect(pointInPolygon(...p, field.points)).toBe(false);
    const second = spotFor(pairs()[0]!, [-150, -80], [near.at]);
    expect(apart(second.at, near.at)).toBeGreaterThan(30);
    // With something where it stood, it goes somewhere else.
    const state = sim.world.resource(Structures);
    const barn: Structure = addStructure(sim.world, "shed", near.at, near.heading);
    const other = spotFor(pairs()[1]!, [-150, -80]);
    for (const p of under(other)) expect(barn.contains(...p, 2)).toBe(false);
    state.list = state.list.filter((s) => s !== barn);
});

test("a combine leaves the wagon, takes the header, brings it back and hitches up without anything jumping", () => {
    for (const from of [[-150, -80], [130, 90], [0, 160]] as Point2[])
        for (const [combine, header] of pairs()) {
            combine.place(from, 0);
            header.place([from[0], from[1] + combine.pin[2] - header.wagon.drawbar[2]]);
            combine.couple(header.wagon);
            const stand = spotFor([combine, header], from);
            const settle = () => {
                for (let i = 0; !combine.settled || (header.laying && header.aboard < 1); i++) {
                    if (i > 20000) throw new Error("it never settles");
                    combine.advance(0.05);
                    header.advance(0.05);
                }
            };
            const drive = (path: Parameters<Harvester["drive"]>[0]) => {
                combine.drive(path);
                settle();
            };
            const setOut: Departure = { from, exit: [] };
            drive(towTo(sim.world, stand, setOut, field));
            combine.uncouple();
            expect(apart(header.wagon.position, stand.at)).toBeLessThan(2);
            expect(Math.abs(angleDelta(header.wagon.shownHeading, stand.heading))).toBeLessThan(0.15);
            stand.at = [...header.wagon.position];
            stand.heading = header.wagon.shownHeading;

            combine.feederUp = true;
            drive(roundToHeader(stand));
            /** How far the header on the feeder is from where it lies on the wagon. */
            const off = () => {
                const [x, z] = combine.toWorld(0, combine.reachUp(header));
                const [wx, wz] = header.wagon.toWorld(header.wagon.cradle[0], header.wagon.cradle[2]);
                return Math.hypot(x - wx, z - wz) + Math.abs(angleDelta(combine.shownHeading, header.wagon.shownHeading + Math.PI / 2));
            };
            expect(off()).toBeLessThan(0.1);
            combine.couple(header);
            expect(header.aboard).toBe(1);
            settle();
            expect(header.aboard).toBe(0);
            combine.feederUp = false;

            // Out over the field and back, the header keeps clear of the wagon once it has backed away.
            const target: Point2 = [20, 10];
            const departure = leaveWagon(stand, target);
            drive([...overField(sim.world, stand, departure, { x: target[0], z: target[1] }), ...backToWagon(sim.world, stand, target)]);
            combine.feederUp = true;
            expect(off()).toBeLessThan(0.1);
            header.laying = true;
            settle();
            combine.uncouple();
            combine.feederUp = false;
            expect(apart(header.wagon.position, stand.at)).toBeLessThan(1e-6);

            drive(roundToHitch(stand));
            const before: Point2 = [...header.position];
            combine.couple(header.wagon);
            expect(apart(header.position, before)).toBeLessThan(0.05);
            drive(pullAway(stand).exit);
            expect(combine.implement).toBe(header.wagon);
        }
});
