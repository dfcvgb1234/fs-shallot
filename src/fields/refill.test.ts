import { expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { DockUsers } from "../haul/trips";
import { VehicleBarn, type Parking, Storehouse, type Structure, type StructurePart, Structures } from "../structures";
import { Intake } from "../planning/intake";
import { CROP, DEFAULT_SETTINGS, FIELD_ID, Ground, type Heightmap, RESOLUTION } from "../terrain";
import { LargeSprayer, MediumSeedDrill, SmallSprayer, type Vehicle, Vehicles, TrackedTractor, FieldTool, SelfPropelledSprayer } from "../vehicles";
import { createField, deleteField, type Field, syncCover } from ".";
import { crewStatus, joinField, wholeField } from "./crew";
import type { Point2 } from "./geometry";
import { refillProblem, type Tank } from "./refill";
import { pickTractor, sendTractor, shelveJobs, stepJobs, type TractorJob, type TractorWork, type WorkTool } from "./tractor-work";

/** Water for a made-up kind of work. */
class WaterTower extends Storehouse {
    readonly kind = "shed" as const;
    readonly label = "Water tower";
    readonly width = 6;
    readonly depth = 6;
    readonly capacity = { water: 1e6 };
    parts(): StructurePart[] {
        return [];
    }
}

const RATE = 0.5;

interface Farm {
    world: World;
    field: Field;
    jobs: TractorJob<WorkTool>[];
    tank(tool: Vehicle): Tank;
    tower: WaterTower;
    /** times each cell of the field was worked */
    worked: Map<string, number>;
    finished: number;
    marks: boolean;
    send(match: (vehicle: Vehicle) => vehicle is WorkTool, joins?: boolean): TractorJob<WorkTool>;
    /** Let it work until something is so. Returns the seconds. */
    until(done: () => boolean, limit?: number): number;
}

const isTool = (vehicle: Vehicle): vehicle is WorkTool => vehicle instanceof FieldTool || vehicle instanceof SelfPropelledSprayer;
let nextId = 1000;

function put<S extends Structure>(world: World, structure: S, at: Point2, heading = 0): S {
    structure.id = nextId++;
    structure.position = at;
    structure.heading = heading;
    structure.construction = null;
    world.resource(Structures).list.push(structure);
    return structure;
}

/** A field of 80 by 60 m with some machines beside it, and a store of what they use up. `capacity` is that of every tank. */
async function onFarm(machines: Vehicle[], capacity: number, check: (farm: Farm) => void, marks = true) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        const barns: Parking[] = [];
        machines.forEach((vehicle, i) => {
            if (i % 2 === 0) barns.push(put(world, new VehicleBarn(), [-60 - 40 * barns.length, -60]));
            const barn = barns[barns.length - 1]!;
            vehicle.id = i + 1;
            vehicle.home = { parking: barn.id, bay: i % 2 };
            const { at, heading } = barn.bayPose(i % 2);
            vehicle.place(at, heading);
            world.resource(Vehicles).list.push(vehicle);
        });
        const tower = put(world, new WaterTower(), [-40, 60], Math.PI / 2);
        tower.putIn("water", 1e6);
        const field = createField(world, [[0, 0], [80, 0], [80, 60], [0, 60]]);
        world.resource(Ground).cover.reset(1024);
        syncCover(world, { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), min: 5, max: 5 } as unknown as Heightmap);
        const tanks = new Map<Vehicle, Tank>();
        const farm: Farm = {
            world,
            field,
            jobs: [],
            tower,
            worked: new Map(),
            finished: 0,
            marks,
            tank(tool) {
                if (!tanks.has(tool)) tanks.set(tool, { level: 0, capacity });
                return tanks.get(tool)!;
            },
            send(match, joins = false) {
                const machine = pickTractor(world, field, farm.jobs, match)!;
                const share = joins ? joinField(world, field, farm.jobs, machine)! : wholeField(world, field, machine);
                farm.jobs = sendTractor(world, work, farm.jobs, field, machine, share);
                return farm.jobs[farm.jobs.length - 1]!;
            },
            until(done, limit = 6000) {
                for (let seconds = 0; seconds < limit; seconds += 0.1) {
                    if (done()) return seconds;
                    for (const vehicle of world.resource(Vehicles).list) vehicle.advance(0.1);
                    farm.jobs = stepJobs(world, work, farm.jobs, 0.1);
                }
                throw new Error(`still waiting: ${machines.map((v) => `${v.model}: ${v.task}`).join(", ")}`);
            },
        };
        const count = (x: number, z: number) => farm.worked.set(`${x} ${z}`, (farm.worked.get(`${x} ${z}`) ?? 0) + 1);
        const work: TractorWork<WorkTool> = {
            verb: () => "Water",
            task: () => "Watering",
            ...(marks && {
                mark: () => (value: number, x: number, z: number) => {
                    if (value & CROP) return value;
                    count(x, z);
                    return value | CROP;
                },
            }),
            supply: {
                tank: (tool) => farm.tank(tool),
                used: () => RATE,
                find: (world) => world.resource(Structures).list.find((s): s is WaterTower => s instanceof WaterTower && s.stockOf("water") > 0) ?? null,
                take: (_, dock, __, amount) => (dock as WaterTower).takeOut("water", amount),
                none: () => "There is no water on the farm",
            },
            finish: () => void farm.finished++,
        };
        check(farm);
    } finally {
        app.dispose();
    }
}

/** How many cells a field has, and how many of them carry the mark. */
function cells(world: World, field: Field): { all: number; marked: number } {
    const { cover } = world.resource(Ground);
    let [all, marked] = [0, 0];
    for (let x = -5; x < 90; x++)
        for (let z = -5; z < 70; z++) {
            const [i, j] = [cover.cell(x + 0.5), cover.cell(z + 0.5)];
            const value = cover.pageAt(i >> 6, j >> 6)?.data[(j & 63) * 64 + (i & 63)] ?? 0;
            if ((value & FIELD_ID) !== field.id) continue;
            all++;
            if (value & CROP) marked++;
        }
    return { all, marked };
}

const spent = (farm: Farm, tools: Vehicle[]) => 1e6 - farm.tower.stockOf("water") - tools.reduce((sum, tool) => sum + farm.tank(tool).level, 0);
/** The field was worked all over, each cell of it paid once. */
function allDone(farm: Farm, tools: Vehicle[]): void {
    const { all, marked } = cells(farm.world, farm.field);
    expect(all).toBeGreaterThan(4500);
    if (farm.marks) {
        expect(marked).toBe(all);
        expect([...farm.worked.values()].every((times) => times === 1)).toBe(true);
    }
    expect(spent(farm, tools)).toBeCloseTo(all * RATE, 3);
}

const refills = (farm: Farm, job: TractorJob<WorkTool>) => {
    let [times, was] = [0, false];
    farm.until(() => {
        const is = job.stage === "refilling";
        if (is && !was) times++;
        was = is;
        return !farm.jobs.includes(job);
    }, 20_000);
    return times;
};

test("an empty tool is filled before the field, and once more whenever it runs out in a lane, with nothing left out or paid twice", () => {
    const tool = new MediumSeedDrill();
    return onFarm([new TrackedTractor(), tool], 700, (farm) => {
        const job = farm.send(isTool);
        const progress: number[] = [];
        farm.until(() => job.stage === "refilling");
        expect(crewStatus(farm.jobs)).toEqual({ state: "travelling", progress: 0 });
        farm.until(() => job.stage === "working" && job.workTo > 0);
        expect(farm.tank(tool).level).toBeCloseTo(700, 6);
        farm.until(() => job.stage === "refilling");
        // It stopped with next to nothing left, in the middle of a lane, and folds before it drives.
        expect(farm.tank(tool).level).toBeLessThan(20);
        expect(job.resumeAt).toBeGreaterThan(0);
        farm.until(() => {
            const status = crewStatus(farm.jobs.filter((j) => !j.cleared));
            if (status) progress.push(status.progress);
            if (job.stage === "refilling" && job.vehicle.speed > 0) expect(tool.open).toBe(0);
            return farm.finished > 0;
        });
        expect(progress.every((p, i) => i === 0 || p >= progress[i - 1]! - 0.02)).toBe(true);
        expect(progress[0]!).toBeGreaterThan(0.2);
        allDone(farm, [tool]);
        farm.until(() => farm.jobs.length === 0);
        expect([tool.tractor, tool.task]).toEqual([null, null]);
    });
});

for (const marks of [true, false])
    test(`a sprayer that drives itself fills up alone, for work that ${marks ? "marks the ground" : "leaves no mark"}`, () => {
        const tool = new LargeSprayer();
        return onFarm(
            [tool],
            900,
            (farm) => {
                const job = farm.send(isTool);
                expect(refills(farm, job)).toBe(3);
                expect(farm.finished).toBe(1);
                allDone(farm, [tool]);
            },
            marks,
        );
    });

test("two that share a field and one store take turns there, and leave nothing out", () => {
    const tools = [new SmallSprayer(), new SmallSprayer()];
    return onFarm([new TrackedTractor(), tools[0]!, new TrackedTractor(), tools[1]!], 500, (farm) => {
        // With drivers for all.
        farm.world.resource(Intake).sandbox = true;
        const first = farm.send(isTool);
        farm.until(() => first.stage === "refilling" && first.begun === true);
        const second = farm.send(isTool, true);
        let together = 0;
        farm.until(() => {
            const users = farm.world.resource(DockUsers).flatMap((list) => [...list()]);
            together = Math.max(together, users.filter((user) => user.docked).length);
            return farm.jobs.length === 0;
        }, 20_000);
        expect(second.lanes.length).toBeGreaterThan(0);
        expect(together).toBe(1);
        allDone(farm, tools);
    }, false);
});

test("with nothing to fill it with it waits, says why, and goes on when there is some", () => {
    const tool = new SmallSprayer();
    return onFarm([new TrackedTractor(), tool], 1000, (farm) => {
        const { world, field, tower } = farm;
        tower.takeOut("water", 1e6);
        const job = farm.send(isTool);
        farm.until(() => refillProblem(world, field.id) !== null);
        expect(refillProblem(world, field.id)).toBe("There is no water on the farm");
        // It never left its bay.
        expect(job.refill!.at).toBe("bay");
        tower.putIn("water", 1200);
        farm.until(() => refillProblem(world, field.id) === null);
        // It runs out, takes the last 200 L, and runs out again.
        farm.until(() => refillProblem(world, field.id) !== null);
        farm.until(() => !job.vehicle.moving);
        expect(job.refill!.docked).toBe(false);
        const [x, z] = job.vehicle.position;
        expect(Math.min(Math.abs(x), Math.abs(x - 80), Math.abs(z), Math.abs(z - 60))).toBeLessThan(0.1);
        // What it took is what is on the field.
        expect(1200 - farm.tank(tool).level + job.lack).toBeCloseTo(farm.worked.size * RATE, 3);
        tower.putIn("water", 1e6);
        farm.until(() => farm.jobs.length === 0);
        expect(cells(world, field).marked).toBe(cells(world, field).all);
        expect(refillProblem(world, field.id)).toBeNull();
    });
});

/** What can come in between: where a machine is with its refill then. */
const MOMENTS: Record<string, (job: TractorJob<WorkTool>) => boolean> = {
    "as it stops in its lane": (job) => job.refill?.step === "stopping",
    "on its way to the store": (job) => job.begun === true && job.refill?.step === "driving" && job.vehicle.travelled > 40,
    "at the store": (job) => job.begun === true && job.refill?.step === "filling",
    "in its bay before it starts": (job) => job.refill?.at === "bay",
};

for (const [when, now] of Object.entries(MOMENTS)) {
    test(`a field that is deleted sends it home ${when}`, async () => {
        for (const machines of [[new TrackedTractor(), new MediumSeedDrill()], [new LargeSprayer()]])
            await onFarm(machines, 700, (farm) => {
                const { world, field } = farm;
                const tool = machines[machines.length - 1] as WorkTool;
                if (when.startsWith("in its bay")) farm.tower.takeOut("water", 1e6);
                const job = farm.send(isTool);
                farm.until(() => now(job));
                deleteField(world, field.id);
                farm.until(() => farm.jobs.length === 0, 600);
                for (const vehicle of machines) {
                    const barn = world.resource(Structures).list.find((s) => s.id === vehicle.home!.parking) as Parking;
                    const { at } = barn.bayPose(vehicle.home!.bay);
                    expect(Math.hypot(vehicle.position[0] - at[0], vehicle.position[1] - at[1])).toBeLessThan(0.1);
                    expect([vehicle.task, vehicle.engaged, vehicle.holding]).toEqual([null, false, false]);
                }
                expect(tool.open).toBe(0);
                expect(world.resource(DockUsers).flatMap((list) => [...list()])).toEqual([]);
            });
    });

    test(`a new map puts it in its bay ${when}`, () => {
        const tool = new MediumSeedDrill();
        return onFarm([new TrackedTractor(), tool], 700, (farm) => {
            if (when.startsWith("in its bay")) farm.tower.takeOut("water", 1e6);
            const job = farm.send(isTool);
            farm.until(() => now(job));
            shelveJobs(farm.world, farm.jobs);
            expect([job.vehicle.task, tool.task, tool.tractor]).toEqual([null, null, null]);
            expect(refillProblem(farm.world, farm.field.id)).toBeNull();
            expect(farm.world.resource(DockUsers).flatMap((list) => [...list()])).toEqual([]);
        });
    });
}

for (const when of ["on its way to the store", "at the store"])
    test(`a store that is pulled down ${when} sends it to another, or has it wait`, () => {
        const tool = new MediumSeedDrill();
        return onFarm([new TrackedTractor(), tool], 700, (farm) => {
            const { world, field, tower } = farm;
            const job = farm.send(isTool);
            farm.until(() => MOMENTS[when]!(job));
            const structures = world.resource(Structures);
            const had = tower.stockOf("water");
            structures.list = structures.list.filter((s) => s !== tower);
            farm.until(() => refillProblem(world, field.id) !== null);
            farm.tower = put(world, new WaterTower(), [120, 30], -Math.PI / 2);
            farm.tower.putIn("water", had);
            farm.until(() => farm.jobs.length === 0);
            allDone(farm, [tool]);
        });
    });

test("work without a supply goes on as ever", () => {
    const tool = new SmallSprayer();
    return onFarm([new TrackedTractor(), tool], Infinity, (farm) => {
        farm.tank(tool).level = Infinity;
        const job = farm.send(isTool);
        expect(refills(farm, job)).toBe(0);
        expect(cells(farm.world, farm.field).marked).toBe(cells(farm.world, farm.field).all);
    });
});
