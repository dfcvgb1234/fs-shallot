import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { filesOf } from "../../tests/imports";
import { buildFarms, STRESS_LAND } from "../bench/farms";
import { acceptProblem, Contracts, isFieldContract, startProblem, waysFor } from "../contracts";
import { settled } from "../countryside";
import { Auctions, type Auction } from "../countryside/auction";
import { Land } from "../countryside/land";
import { today } from "../economy/clock";
import { Fields, plant, setCrop, sowing } from "../fields";
import { Baling } from "../fields/baling";
import { Harvest } from "../fields/harvest";
import { HeaderTrips } from "../fields/header-trip";
import { Irrigating } from "../fields/irrigation";
import { Mowing } from "../fields/mowing";
import { assignRotation, createRotation, Rotations, setBaling, setCare } from "../fields/rotation";
import { Sowing } from "../fields/sowing";
import { Tilling } from "../fields/tillage";
import { Treating } from "../fields/treatment";
import { Haul } from "../haul";
import { BaleHaul } from "../haul/bales";
import { GoodsHaul } from "../haul/goods-jobs";
import { Loading } from "../haul/loading";
import { Planning } from "../planning";
import type { Drawn } from "../planning/drawn";
import { Host } from "../protocol/host";
import { Moves } from "../relocate";
import { Parking, STRUCTURE_TYPES, Structures } from "../structures";
import { Ground, Terrain } from "../terrain";
import {
    DiscMower, FlatBaleTrailer, FourFurrowPlough, GrainHeader, MediumBaler, MediumCombine, MediumSpreader, RowCropTractor, SelfLoadingBaleTrailer, SmallSprayer, TandemWaterTanker, TrackedTractor,
    UtilityTractor, VEHICLE_MODELS, Vehicles, WheelLoader,
} from "../vehicles";
import { setWeather } from "../weather";
import { Moisture } from "../weather/moisture";
import { CLASSES } from "./copied";
import { buyWithSpace, placeNear, staff } from "./places";
import { type Save, saveProblem, writeSave } from "./save";
import { type About, aboutOf, contentsOf, fromFile, toFile } from "./save-file";
import { CLASS_NAMES, NOT_SAVED, PARTS_OF_OTHERS, SAVED, SAVE_FORMAT, savedPart, type SavedPart } from "./saved";
import { createSim, Sim } from "./testing";

setDefaultTimeout(120_000);

async function open(save: Save): Promise<Sim> {
    const host = await Host.start({ save, budget: Infinity });
    return new Sim(host.world, () => host.dispose());
}

/** The parts of the game in which two farms differ. */
function differing(a: Sim, b: Sim): string[] {
    const [of, other] = [a.hash(), b.hash()];
    return (Object.keys(of) as (keyof typeof of)[]).filter((part) => of[part] !== other[part]);
}

const WORK = { harvest: Harvest, sow: Sowing, till: Tilling, treat: Treating, irrigate: Irrigating, mow: Mowing, bale: Baling, grain: Haul, bales: BaleHaul, goods: GoodsHaul, load: Loading };

/** All that is going on, as the kind of work and how far it is. */
function going({ world }: Sim): string[] {
    const { items, projects } = world.resource(Planning);
    return [
        ...Object.entries(WORK).flatMap(([name, work]) => world.resource(work as { create(): { jobs: { stage: string }[] } }).jobs.map(({ stage }) => `${name} ${stage}`)),
        ...world.resource(HeaderTrips).list.map(({ phase }) => `header ${phase}`),
        ...world.resource(Moves).list.map(({ stage }) => `move ${stage}`),
        ...items.map(({ spec }) => `plan ${spec.kind}`),
        ...projects.map(({ work }) => `build ${work.kind}`),
        ...world.resource(Contracts).list.map(({ kind, state }) => `contract ${kind} ${state}`),
        ...world.resource(Structures).list.flatMap((s) => (s instanceof Parking && s.orders.some((order) => order) ? ["order"] : [])),
        ...(world.resource(Auctions).coming ? ["auction"] : []),
    ];
}

/**
 * Let a farm go on, and save it whenever something is going on that wasn't at a save before. What is opened again has to
 * go on just as the farm itself does, to the last bit. Returns what was going on at the saves.
 */
async function follow(sim: Sim, seconds: number, { stride = 4, each = () => {} }: { stride?: number; each?: (turn: number) => void } = {}): Promise<Set<string>> {
    const seen = new Set<string>();
    const after = 40;
    for (let t = 0, turn = 0; t < seconds; t += stride, turn++) {
        each(turn);
        sim.run(stride, 1);
        const fresh = going(sim).filter((what) => !seen.has(what));
        if (!fresh.length) continue;
        for (const what of fresh) seen.add(what);
        const other = await open(writeSave(sim.world));
        sim.run(after, 1);
        other.run(after, 1);
        t += after;
        expect({ saved: [...new Set(fresh)], differing: differing(sim, other) }).toEqual({ saved: [...new Set(fresh)], differing: [] });
        other.dispose();
    }
    return seen;
}
const expectAll = (seen: Set<string>, ...what: string[]) => expect(what.filter((w) => !seen.has(w))).toEqual([]);
/** What a kind of work goes through. */
const stages = (work: string, all: string) => all.split(" ").map((stage) => `${work} ${stage}`);

test("a farm that grows grain goes on as it was, whenever it is saved", async () => {
    const sim = await createSim({ land: { ...STRESS_LAND, size: 2048 } });
    const { world } = sim;
    buildFarms(world, 16);
    const [rotation] = world.resource(Rotations).list;
    for (const care of ["fertilize", "herbicide"] as const) setCare(world, rotation!.id, care, true);
    for (const Model of [MediumCombine, GrainHeader, SmallSprayer, MediumSpreader, WheelLoader, UtilityTractor]) buyWithSpace(world, Model, [0, 0], 350);
    placeNear(world, "flat-storage", [0, 0], world.resource(Structures).list[0]!, 350);
    staff(world, 8);
    const seen = await follow(sim, 3500);
    expectAll(
        seen,
        ...stages("harvest", "fetching working parking"),
        ...stages("header", "towing taking cutting hitching home"),
        ...stages("till", "fetching working"),
        ...stages("sow", "fetching refilling working"),
        ...stages("grain", "hitching collecting loading delivering tipping returning"),
        ...stages("goods", "hitching fetching loading delivering unloading returning"),
        ...stages("load", "coming lining reaching returning"),
    );
    sim.dispose();
});

test("so does one that makes hay, and one that waters, sprays and spreads", async () => {
    const hay = await createSim({ month: 4, money: 1e7, land: { size: 2048 } });
    const fields = [hay.field([[-120, -50], [-5, -50], [-5, 50], [-120, 50]]), hay.field([[5, -50], [120, -50], [120, 50], [5, 50]])];
    hay.farm({ around: 140, machines: [TrackedTractor, RowCropTractor, UtilityTractor, DiscMower, MediumBaler, SelfLoadingBaleTrailer, FlatBaleTrailer], buildings: ["hay-shelter", "market"], workers: 6 });
    const rotation = createRotation(hay.world, ["grass"]).id;
    assignRotation(hay.world, fields.map((f) => f.id), rotation);
    setBaling(hay.world, rotation, true);
    for (const { id } of fields) setCrop(hay.world, id, "grass");
    expectAll(await follow(hay, 2800), ...stages("mow", "fetching working parking"), ...stages("bale", "fetching working parking"), ...stages("bales", "hitching travelling collecting stowing delivering unloading returning parking"));
    hay.dispose();

    const sim = await createSim({ month: 5, money: 1e7, land: { size: 2048 }, weather: true });
    const { world } = sim;
    setWeather(world, "clear");
    const wheat = sim.field([[-120, -50], [-5, -50], [-5, 50], [-120, 50]]);
    sim.farm({ around: 140, machines: [RowCropTractor, TandemWaterTanker, UtilityTractor, SmallSprayer, MediumSpreader], buildings: ["water-tank"], supplies: { "fertilizer-silo": { "solid-fertilizer": 5000 }, "liquid-tank": { herbicide: 5000 } }, workers: 4 });
    plant(world, wheat.id, "wheat", { ...sowing("wheat", today(world) - 8.5, 1, 0.9), drilled: false });
    world.resource(Moisture).clear();
    const seen = await follow(sim, 1200, {
        each: () => {
            for (const command of [{ type: "treat", treatment: "herbicide" }, { type: "treat", treatment: "solid" }, { type: "irrigate" }] as const) sim.send({ ...command, field: wheat.id });
        },
    });
    expectAll(seen, ...stages("irrigate", "fetching refilling working"), ...stages("treat", "fetching refilling working"));
    sim.dispose();
});

test("so do a plan, what is being built, a machine on order and machines that move to another barn", async () => {
    const sim = await createSim({ month: 3, money: 1e7, land: { size: 2048 } });
    const { world } = sim;
    const { barn } = sim.farm({ around: 60, machines: [RowCropTractor, UtilityTractor, FourFurrowPlough, MediumBaler], buildings: ["vehicle-barn"], workers: 4 });
    sim.send({ type: "openPlan", open: true });
    const square = (x: number, z: number, size: number): [number, number][] => [[x, z], [x + size, z], [x + size, z + size], [x, z + size]];
    const drawn: Drawn[] = [
        { kind: "field", points: square(-300, 300, 60) },
        { kind: "area", surface: "gravel", points: square(-200, 300, 20) },
        { kind: "barrier", type: "wood-fence", points: [[-300, 260], [-260, 260]] },
        { kind: "gate", at: [-280, 260], slack: 0.5 },
        { kind: "structure", structure: "silo", position: [-150, 310], heading: 0 },
        { kind: "plant", species: "oak", x: -120, z: 310, angle: 0, scale: 1 },
        { kind: "road", type: "dirt-road", pieces: [{ points: [[-300, 400], [-200, 420]], curve: new Set(), bridge: null }] },
    ];
    for (const what of drawn) expect(sim.send({ type: "build", drawn: what })).toBeNull();
    sim.send({ type: "clearPlants", at: [300, 300], radius: 60, sweep: 1 });
    sim.send({ type: "shapeGround", tool: "raise", at: [200, 200], brush: { radius: 20, strength: 1 }, lower: false, seconds: 1 });
    // The ground may be anywhere while the button is held.
    expect(saveProblem(world)).toBe("Let go of the ground first");
    sim.send({ type: "endShaping" });
    const kinds = "field area barrier gate structure plant road clear";
    const seen = await follow(sim, 1500, {
        each(turn) {
            if (turn === 2) for (const command of [{ type: "confirmPlan" }, { type: "order", model: "Grain truck", bay: null }] as const) expect(sim.send(command)).toBeNull();
            // Something is in the plan again while the rest is built.
            if (turn === 3) {
                sim.send({ type: "openPlan", open: true });
                sim.send({ type: "build", drawn: { kind: "structure", structure: "silo", position: [-150, 500], heading: 0 } });
            }
            if (turn === 4) for (const bay of [0, 2]) expect(sim.send({ type: "setFilter", parking: barn.id, bay, models: ["Grain truck"] })).toBeNull();
        },
    });
    expectAll(seen, ...stages("plan", `${kinds} stroke`), ...stages("build", "area barrier gate structure road planting clear earthworks"), "order", ...stages("move", "hitching moving parking"));

    // The hill that was made is there again to the last bit, and can be dug away as if it had never been saved.
    const other = await open(writeSave(world));
    const [a, b] = [sim, other].map((s) => s.world.resource(Terrain));
    expect(a!.edited).toBe(true);
    for (const key of ["base", "offsets"] as const) expect(Buffer.compare(new Uint8Array(a![key]!.buffer), new Uint8Array(b![key]!.buffer))).toBe(0);
    other.dispose();
    sim.dispose();
});

test("so does one among neighbours, with contracts, weather and auctions", async () => {
    const sim = await createSim({ month: 2, money: 5e7, land: { size: 2048 }, countryside: true, weather: true });
    const { world } = sim;
    sim.until(() => settled(world), { stride: 0.1 });
    for (const { id } of world.resource(Land).plots.slice(0, 6)) sim.send({ type: "buyPlot", plot: id });
    sim.farm({ around: 60, machines: [SmallSprayer, MediumSpreader, UtilityTractor, RowCropTractor], buildings: ["silo"], workers: 6 });
    const seen = await follow(sim, 9000, {
        stride: 20,
        each() {
            for (const contract of world.resource(Contracts).list) {
                if (contract.state === "offered" && !acceptProblem(world, contract)) sim.send({ type: "acceptContract", contract: contract.id });
                const way = contract.state === "active" && isFieldContract(contract) && waysFor(world, contract).find((w) => !startProblem(world, contract, w));
                if (way) sim.send({ type: "startContract", contract: contract.id, way });
            }
        },
    });
    expectAll(seen, "contract fertilize offered", "contract fertilize active", "contract fertilize ended", "treat working", "auction");
    world.resource(Auctions).live = {} as Auction;
    expect(saveProblem(world)).toBe("Wait until the auction is over");
    expect(() => writeSave(world)).toThrow("auction");
    sim.dispose();
});

test("whatever the rules keep is saved, or there is a reason not to", () => {
    const kept = new Set<string>();
    // The rules, and what orders and panels are made of.
    for (const file of [...filesOf(join(import.meta.dir, "index.ts")), ...filesOf(join(import.meta.dir, "serve.ts"))])
        for (const [, name] of readFileSync(file, "utf8").matchAll(/^(?:export )?const (\w+)[^=\n]*= \{\s*(?:\/\*\*.*\*\/\s*)?create\b/gm)) kept.add(name!);
    // It did find them.
    expect(kept.size).toBeGreaterThan(50);
    expect([...kept].filter((name) => !(name in SAVED) && !(name in NOT_SAVED))).toEqual([]);
    expect([...Object.keys(SAVED), ...Object.keys(NOT_SAVED)].filter((name) => !kept.has(name))).toEqual([]);
    const plain: unknown[] = [Object, Array, Map];
    const named = new Set<unknown>(CLASS_NAMES.map(([, type]) => type));
    expect(CLASSES.filter((type) => !named.has(type) && !plain.includes(type)).map(({ name }) => name)).toEqual([]);
    expect(new Set(CLASS_NAMES.map(([name]) => name)).size).toBe(CLASS_NAMES.length);
});

test("farms that were saved before can still be opened", async () => {
    // What there was in saves so far, a line for each thing that has something in it.
    const file = join(import.meta.dir, "saved-shape.txt");
    const sim = await createSim();
    const shape = new Map<string, Set<string>>();
    const add = (name: string, keys: Iterable<string>) => shape.set(name, new Set([...(shape.get(name) ?? []), ...keys]));
    const keysOf = (object: object) => Object.entries(object).flatMap(([key, value]) => (typeof value === "function" ? [] : [key]));
    for (const name of Object.keys(SAVED) as SavedPart[]) {
        const state = savedPart(sim.world, name);
        add(name, state instanceof Map ? [] : keysOf(state).filter((key) => !SAVED[name].without.includes(key)));
    }
    for (const [name, type] of CLASS_NAMES) {
        add("the names of classes", [name]);
        if (PARTS_OF_OTHERS.has(type)) continue;
        const of = VEHICLE_MODELS.includes(type as never) ? "machines" : STRUCTURE_TYPES.includes(type as never) ? "buildings" : name;
        add(of, keysOf(new type()));
    }
    sim.dispose();
    const now = [`format ${SAVE_FORMAT}`, ...[...shape].map(([name, keys]) => `${name}: ${[...keys].sort().join(" | ")}`), ""].join("\n");
    if (process.env.UPDATE_SAVED_SHAPE || !existsSync(file)) writeFileSync(file, now);
    const [first, ...lines] = readFileSync(file, "utf8").trim().split("\n");
    const gone = lines.flatMap((line) => {
        const at = line.indexOf(": ");
        const name = line.slice(0, at);
        return line.slice(at + 2).split(" | ").filter((key) => key && !shape.get(name)?.has(key)).map((key) => `${name}: ${key}`);
    });
    const told = "UPDATE_SAVED_SHAPE=1 bun test ./src/sim/save.test.ts";
    if (first === `format ${SAVE_FORMAT}` && gone.length) throw new Error(`Farms that were saved have these, and the rules no longer do: ${gone.join("; ")}. Raise SAVE_FORMAT in src/sim/saved.ts, and run ${told}`);
    if (now !== readFileSync(file, "utf8")) throw new Error(`There is something new in saved farms. Write it down with ${told}`);
});

test("a file is whole or says what is wrong, and what is whole of it can be read", async () => {
    const sim = await createSim({ month: 6, money: 1234 });
    sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]], { crop: "wheat" });
    sim.farm({ machines: [MediumCombine], workers: 1 });
    const save = writeSave(sim.world);
    const about: About = { format: SAVE_FORMAT, farm: "a", farmName: "Hill \"Farm\"", name: "Before harvest", savedAt: 1, date: "July", elapsed: 2, money: 1234, fields: 1, machines: 1, buildings: 2, seed: 1234, size: 1024, view: null };
    const file = await toFile(about, save);
    expect(aboutOf(file)).toEqual(about);
    // Any program can read it.
    expect(JSON.parse(file).parts.Money.data.balance).toBe(sim.money);
    const read = await fromFile(file);
    expect(read.about).toEqual(about);
    expect(read.save).toEqual(save);
    // Also when it went through a program that ends lines another way.
    expect((await fromFile(file.replaceAll("\n", "\r\n"))).about).toEqual(about);
    const other = await open(read.save);
    for (const s of [sim, other]) s.run(20, 1);
    expect(differing(sim, other)).toEqual([]);
    other.dispose();

    const bad = file.replace('"balance":1234', '"balance":9999');
    expect(bad).not.toBe(file);
    expect(fromFile(bad)).rejects.toThrow("The file is damaged: Money is not whole");
    expect(contentsOf(bad)).toMatchObject({ about, damaged: { Money: expect.stringContaining("9999") }, missing: [] });
    const cut = contentsOf(file.slice(0, file.indexOf('\n"Weather"') + 20));
    expect(cut.about).toEqual(about);
    expect(Object.keys(cut.parts)).toContain("Vehicles");
    expect(cut.missing).toEqual(expect.arrayContaining(["Weather", "Workers", "heights"]));
    expect(fromFile(file.slice(0, 40_000))).rejects.toThrow(/damaged: \d+ parts of it are not whole/);
    for (const text of ["", "hello", "{}", '{"a": 1}']) expect(fromFile(text)).rejects.toThrow("This is not a saved farm");
    expect(fromFile(await toFile({ ...about, format: SAVE_FORMAT + 1 }, save))).rejects.toThrow("a newer version");
    expect(fromFile(await toFile({ ...about, format: SAVE_FORMAT - 1 }, save))).rejects.toThrow("an older version");
    sim.dispose();
});
