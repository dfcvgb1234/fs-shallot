import { afterEach, expect, test } from "bun:test";
import type { World } from "@dylanebert/shallot";
import { Clock } from "../economy/clock";
import { Loans } from "../economy/loans";
import { PANELS, type PanelName } from "../sim/panels";
import { inProcess } from "../sim/serve";
import { createSim, type Sim } from "../sim/testing";
import type { LiquidTank } from "../structures";
import { GrainTruck, UtilityTractor } from "../vehicles";
import { connect, look, send } from ".";

let sim: Sim | null = null;
afterEach(() => sim?.dispose());

async function farm() {
    sim = await createSim({ month: 4, money: 500_000 });
    const { world } = sim;
    connect(world, inProcess(world));
    const { buildings } = sim.farm({ buildings: ["market", "farmhouse", "workers-cabin"], supplies: { "seed-silo": { "wheat-seed": 100 }, "liquid-tank": {} } });
    const [market, house, cabin, seed, tank] = buildings.map((b) => b.id) as [number, number, number, number, number];
    return { sim, world, market, house, cabin, seed, tank, tankItself: buildings[4] as LiquidTank };
}

test("time is stopped and set going", async () => {
    const { world } = await farm();
    expect(await send(world, { type: "speed", speed: 10 })).toBeNull();
    expect(look(world, "topBar")).toMatchObject({ speed: 10, paused: false, balance: 500_000 });
    await send(world, { type: "pause" });
    expect(look(world, "topBar")!.paused).toBe(true);
    expect(world.resource(Clock).paused).toBe(true);
});

test("a market takes an order, and what it is asked about comes with it", async () => {
    const { world, market } = await farm();
    expect(await send(world, { type: "sell", market, good: "rye", amount: Infinity })).toBeNull();
    const seen = look(world, "market", { id: market, good: "rye" })!;
    expect(seen.good).toBe("rye");
    expect(seen.goods.find((g) => g.good === "rye")!.order).toBe(Infinity);
    expect(seen.problem).toContain("Buy a truck");
    await send(world, { type: "sell", market, good: "rye", amount: 0 });
    expect(look(world, "market", { id: market, good: "rye" })!.goods.every((g) => g.order === null)).toBe(true);
});

test("supplies are bought, and what can't be says why", async () => {
    const { world, seed, tank, tankItself } = await farm();
    const stock = () => look(world, "supplies", { id: seed, good: "wheat-seed", amount: 500 })!;
    const { cost } = stock();
    expect(await send(world, { type: "buySupply", store: seed, good: "wheat-seed", amount: 500 })).toBeNull();
    expect(stock().goods.find((g) => g.good === "wheat-seed")!.stock).toBeCloseTo(600);
    expect(look(world, "topBar")!.balance).toBeCloseTo(500_000 - cost);
    expect(await send(world, { type: "buySupply", store: seed, good: "wheat-seed", amount: 1e9 })).toContain("more fits");
    await send(world, { type: "autoBuy", store: seed, good: "wheat-seed", on: true });
    expect(stock().goods.filter((g) => g.auto).map((g) => g.good)).toEqual(["wheat-seed"]);

    expect(await send(world, { type: "setLiquid", store: tank, liquid: "herbicide" })).toBeNull();
    // What was looked at before is no longer kept in it: the first good that is.
    expect(look(world, "supplies", { id: tank, good: "liquid-fertilizer", amount: 1 })).toMatchObject({ good: "herbicide", tank: { liquid: "herbicide", problem: null } });
    tankItself.putIn("herbicide", 400);
    expect(await send(world, { type: "setLiquid", store: tank, liquid: "liquid-fertilizer" })).toContain("has to be empty");
    // It is that already, whatever is in it.
    expect(await send(world, { type: "setLiquid", store: tank, liquid: "herbicide" })).toBeNull();
});

test("workers come and go", async () => {
    const { world, house, cabin } = await farm();
    expect(await send(world, { type: "hire", house, kind: "permanent" })).toBeNull();
    const [person] = look(world, "housing", { id: house })!.residents;
    expect(person).toMatchObject({ kind: "permanent", task: null, unpaid: null, leaving: false });
    expect(look(world, "drivers")).toMatchObject({ free: 2, count: 2, you: null, wages: person!.wage });
    expect(await send(world, { type: "dismiss", worker: person!.id })).toBeNull();
    expect(look(world, "housing", { id: house })!.residents[0]!.leaving).toBe(true);
    expect(await send(world, { type: "dismiss", worker: 999 })).toBe("They no longer work here");
    expect(await send(world, { type: "hire", house: cabin, kind: "permanent" })).toContain("farmhouse");
    await send(world, { type: "setWanted", house: cabin, step: "sowing", count: 2 });
    expect(look(world, "housing", { id: cabin })!.wanted!.sowing).toBe(2);
});

test("the bank's news is read once", async () => {
    const { world } = await farm();
    world.resource(Loans).news = "The bank has news";
    expect(look(world, "bankNews")).toBe("The bank has news");
    await send(world, { type: "bankNewsRead" });
    expect(look(world, "bankNews")).toBe("");
    expect(look(world, "bank")).toMatchObject({ balance: 500_000, debt: 0, loans: [], contracts: null, blocked: false });
    expect(await send(world, { type: "payOff", loan: 7 })).toBe("That loan is paid off");
});

test("machines are listed with what they do, and each says where it is kept and where it goes", async () => {
    const { sim, world } = await farm();
    const [truck] = sim.farm({ machines: [GrainTruck] }).machines;
    expect(look(world, "machines")).toEqual([{ id: truck!.id, model: truck!.model, color: truck!.color, status: "Parked" }]);
    const card = () => look(world, "machine", { id: truck!.id })!;
    expect(card().home!.id).toBe(truck!.home!.parking);
    expect(card().sections[0]!.rows).toContainEqual(["Driver", "–"]);
    expect(look(world, "paths")![0]).toMatchObject({ id: truck!.id, task: null, steps: [] });

    const [x, z] = truck!.position;
    truck!.task = "Hauling grain";
    truck!.drive([{ x, z: z + 20, why: "Leave" }, { x, z: z + 40, why: "Follow" }]);
    expect(look(world, "machines")![0]!.status).toBe("Hauling grain");
    const [path] = look(world, "paths")!;
    expect(path).toMatchObject({ waypoints: 2, task: "Hauling grain" });
    expect(look(world, "routes")).toEqual([{ id: truck!.id, ahead: [x, z + 20, 0, x, z + 40, 0] }]);
    expect(path!.steps.map((step) => step.why)).toEqual(["Leave", "Follow"]);
    expect(look(world, "machine", { id: 999 })).toBeNull();
});

test("what is gone, or is something else, is said to be gone and shows nothing", async () => {
    const { world, market, house } = await farm();
    expect(await send(world, { type: "sell", market: house, good: "rye", amount: 5 })).toBe("It is no longer there");
    expect(look(world, "market", { id: house, good: null })).toBeNull();
    expect(look(world, "housing", { id: market })).toBeNull();
});

/** Where something holds more than numbers, text, lists and plain objects. */
function notPlain(value: unknown, at: string): string[] {
    if (value === null || typeof value !== "object") return typeof value === "function" || typeof value === "symbol" ? [at] : [];
    if (Array.isArray(value)) return value.flatMap((v, i) => notPlain(v, `${at}[${i}]`));
    return Object.getPrototypeOf(value) === Object.prototype ? Object.entries(value).flatMap(([key, v]) => notPlain(v, `${at}.${key}`)) : [at];
}

test("every panel gets plain data, with nothing of the rules in it", async () => {
    const { sim, world, market, house, seed } = await farm();
    await send(world, { type: "hire", house, kind: "permanent" });
    const [tractor] = sim.farm({ machines: [UtilityTractor] }).machines;
    tractor!.drive([{ x: 0, z: 20, why: "Leave" }]);
    const subjects: Partial<Record<PanelName, object>> = { market: { id: market, good: null }, supplies: { id: seed, good: null, amount: 1 }, housing: { id: house }, machine: { id: tractor!.id } };
    for (const [name, panel] of Object.entries(PANELS)) {
        // As the rules give it, before it is copied.
        const data = (panel as (world: World, subject?: object) => unknown)(world, subjects[name as PanelName]);
        expect(data, `${name} shows nothing here: give it something to look at`).not.toBeNull();
        expect(notPlain(data, name)).toEqual([]);
    }
});
