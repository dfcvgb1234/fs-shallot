import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { TIMEOUT } from "@dylanebert/shallot/testing";
import type { Point2 } from "../src/fields/geometry";
import { addStructure, buyVehicle, orderVehicle, type Parking, placementProblem, setFilter, Structures } from "../src/structures";
import { type Carrier, RowCropTractor, SHOP, Tillage, TrackedTractor, UtilityTractor, type Vehicle, Vehicles } from "../src/vehicles";
import { angleDelta } from "../src/vehicles/rig";
import { type Farm, openFarm } from "./farm";

// Ploughs, cultivators and harrows: bought from the shop, kept in large spaces, and moved by tractors. Run by path: `bun test ./tests/implements.test.ts`. With SHALLOT_CAPTURE_DIR set it draws the game too, and writes PPM frames.
setDefaultTimeout(TIMEOUT.node * (process.env.SHALLOT_CAPTURE_DIR ? 12 : 3));
const TOOLS = SHOP.filter((Model) => new Model() instanceof Tillage);
let sim: Farm;
/** a row for the twelve, and one behind it, facing the other way, for the tractors and with room to move to */
let front: Parking[];
let back: Parking[];

beforeAll(async () => {
    sim = await openFarm({ sandbox: true, month: 5 });
});
afterAll(() => sim?.dispose());

/** Let game time pass, a second of it a frame, until something is so. */
const until = (done: () => boolean, limit = 1500) => sim.until(done, { limit });

const stands = (vehicle: Vehicle, parking: Parking) => {
    const { at, heading } = parking.bayPose(0);
    expect(parking.bays[0]).toBe(vehicle);
    expect(Math.hypot(vehicle.position[0] - at[0], vehicle.position[1] - at[1])).toBeLessThan(0.2);
    expect(Math.abs(angleDelta(vehicle.heading, heading))).toBeLessThan(0.05);
};

test("all twelve are bought from the shop into large spaces, and their models are drawn", async () => {
    const { world } = sim;
    const state = world.resource(Structures);
    const lay = (origin: Point2) => {
        const put = (i: number, n: number, z: number, heading: number) => addStructure(world, "parking-large", [origin[0] + (i - (n - 1) / 2) * 7.5, origin[1] + z], heading) as Parking;
        front = TOOLS.map((_, i) => put(i, TOOLS.length, 0, 0));
        back = [0, 1, 2, 3, 4, 5].map((i) => put(i, 6, -14.5, Math.PI));
        return [...front, ...back];
    };
    let found = false;
    search: for (let r = 0; r < 500; r += 20)
        for (let a = 0; a < 12; a++) {
            const made = lay([Math.sin(a * 0.52) * r, Math.cos(a * 0.52) * r]);
            found = made.every((space) => !placementProblem(world, space));
            if (found) break search;
            state.list = state.list.filter((s) => !made.includes(s as Parking));
        }
    expect(found).toBe(true);
    for (const [i, Model] of TOOLS.entries()) expect(orderVehicle(world, Model, { parking: front[i]!, bay: 0 })).toEqual({ parking: front[i]!, bay: 0 });
    until(() => front.every((space) => space.bays[0]), 10);
    for (const [i, Model] of TOOLS.entries()) {
        const tool = front[i]!.bays[0]!;
        expect(tool.model).toBe(new Model().model);
        stands(tool, front[i]!);
    }
    for (const [i, Model] of [UtilityTractor, RowCropTractor, TrackedTractor].entries()) buyVehicle(world, back[i]!, Model);
    world.step(1 / 60);
    for (const [k, name] of ["ploughs", "cultivators", "disc-harrows", "seedbed-cultivators"].entries()) await sim.picture(name, front[k * 3 + 1]!.toWorld(0, 1), 32, front[0]!.heading + 0.55);
    await sim.picture("implements", front[5]!.toWorld(13, 0), 50, front[0]!.heading + 0.2);
});

test("tractors move them to other spaces, the widest behind the strongest", async () => {
    const { world } = sim;
    // A mounted plough, the longest one, and a harrow that opens to twelve meters.
    const moved = [front[0]!, front[2]!, front[8]!].map((space) => space.bays[0] as Tillage);
    const pulledBy = new Map<Tillage, Carrier>();
    for (const [i, tool] of moved.entries()) {
        setFilter(world, { parking: [front[0]!, front[2]!, front[8]!][i]!, bay: 0 }, new Set());
        let away = false;
        until(() => {
            if (tool.tractor) pulledBy.set(tool, tool.tractor);
            const space = [front[0]!, front[2]!, front[8]!][i]!;
            if (!away && tool.tractor && Math.hypot(tool.position[0] - space.position[0], tool.position[1] - space.position[1]) > 22) return (away = true);
            return false;
        });
        await sim.picture(`moving-${i}`, tool.position, 24, tool.heading + 1.1);
        until(() => world.resource(Vehicles).list.every((v) => !v.task));
        const space = back.find((s) => s.bays[0] === tool)!;
        stands(tool, space);
    }
    expect(pulledBy.get(moved[2]!)).toBeInstanceOf(TrackedTractor);
    for (const [i, space] of back.slice(0, 3).entries()) {
        expect(space.bays[0]).toBeInstanceOf([UtilityTractor, RowCropTractor, TrackedTractor][i]!);
        stands(space.bays[0]!, space);
    }
});
