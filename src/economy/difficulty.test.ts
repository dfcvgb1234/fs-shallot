import { describe, expect, test } from "bun:test";
import type { World } from "@dylanebert/shallot";
import { atOncePrice, buyCost, Pigsty } from "../animals";
import { choose } from "../countryside/choice";
import { Contracts, makeOffers } from "../contracts";
import { isFieldContract } from "../contracts/state";
import { plant } from "../fields";
import { sowing } from "../fields/crop-types";
import { planCost } from "../planning";
import { panelData } from "../sim/panels";
import { createSim, type Sim } from "../sim/testing";
import { SeedSilo } from "../structures";
import { UtilityTractor } from "../vehicles";
import { Clock, MONTH, today } from "./clock";
import { AMOUNT_LIST, AMOUNTS, Difficulty, type DifficultyChoice, LEVEL_LIST, LEVELS, levelOf, readDifficulty } from "./difficulty";
import { borrowable, Loans } from "./loans";
import { markets, priceNow } from "./market";
import { Money } from "./money";
import { assets } from "./net-worth";
import { STRUCTURE_PRICES, vehiclePrice, WAGES, WATER_PRICE } from "./prices";

const balance = (world: World) => world.resource(Money).balance;
const set = (sim: Sim, change: Partial<DifficultyChoice>) => expect(sim.send({ type: "setDifficulty", change })).toBeNull();
/** What the balance changes by while something is done. */
function costOf(sim: Sim, act: () => void): number {
    const before = balance(sim.world);
    act();
    return before - balance(sim.world);
}

describe("levels", () => {
    test("each is known by its rules, can be set by hand, and comes back as it was stored", () => {
        for (const name of LEVEL_LIST) {
            const level = LEVELS[name];
            expect(levelOf(level, { started: false })).toBe(name);
            for (const key of AMOUNT_LIST) {
                const { least, most, step } = AMOUNTS[key];
                expect(level[key]).toBeWithin(least, most + 1e-9);
                expect(Math.abs(level[key] / step - Math.round(level[key] / step))).toBeLessThan(1e-9);
            }
            expect(readDifficulty(JSON.parse(JSON.stringify(level)))).toEqual(level);
        }
        expect(levelOf({ ...LEVELS.hard, paid: 0.85 }, { started: false })).toBeNull();
        // The money a game started with is spent long since.
        expect(levelOf({ ...LEVELS.hard, money: 60_000 }, { started: true })).toBe("hard");
        expect(levelOf({ ...LEVELS.hard, money: 60_000 }, { started: false })).toBeNull();
    });

    test("each is harder than the one before", () => {
        const harder = LEVEL_LIST.map((name) => LEVELS[name]);
        for (const [i, level] of harder.entries()) {
            const next = harder[i + 1];
            if (!next) continue;
            for (const key of ["money", "paid"] as const) expect(next[key]).toBeLessThan(level[key]);
            for (const key of ["buying", "running", "weather", "interest"] as const) expect(next[key]).toBeGreaterThan(level[key]);
        }
    });
});

test("a new game starts with the money of its difficulty, and one that goes on keeps what it has", async () => {
    const sim = await createSim();
    const { world } = sim;
    world.resource(Clock).elapsed = 0;
    choose(world, { difficulty: { ...LEVELS["very-hard"] } });
    expect(balance(world)).toBe(250_000);
    sim.run(MONTH / 10);
    const left = balance(world);
    choose(world, { difficulty: { ...LEVELS.relaxed } });
    set(sim, LEVELS.easy);
    expect(balance(world)).toBe(left);
    expect(panelData(world, "difficulty")).toEqual(LEVELS.easy);
    sim.dispose();
});

test("each rule changes its own amounts, and what is shown is what is paid", async () => {
    const sim = await createSim({ month: 4, money: 3_000_000 });
    const { world } = sim;
    const { buildings } = sim.farm({ buildings: ["pigsty", "seed-silo", "water-tank", "farmhouse", "parking-small", "parking-small", "market"], workers: 1 });
    const pigsty = buildings.find((b) => b instanceof Pigsty)!;
    const silo = buildings.find((b) => b instanceof SeedSilo)!;
    const tank = buildings.find((b) => b.kind === "water-tank")!;
    const market = markets(world)[0]!;
    const trade = market.trade.wheat;
    const model = new UtilityTractor().model;
    const shown = () => ({
        machine: panelData(world, "shop", { model, bay: null }).cost,
        seed: panelData(world, "supplies", { id: silo.id, good: "wheat-seed", amount: 1000 }).cost,
        water: (panelData(world, "water", { id: tank.id }) as { price: number }).price,
        wages: panelData(world, "bank").running.wages,
        wheat: panelData(world, "market", { id: market.id, good: "wheat" }).goods.find((g) => g.good === "wheat")!.price,
        pigs: buyCost(world, pigsty, 10),
        soldPigs: atOncePrice(world, pigsty, 10),
        overdraft: panelData(world, "bank").overdraftRate,
        loan: panelData(world, "loanOffers", { purchase: { what: "machine", model, bay: null }, every: 1 }).offers[0]!.rate,
    });
    const usual = shown();
    expect(usual).toMatchObject({ machine: vehiclePrice(new UtilityTractor()).cost, water: WATER_PRICE, wages: WAGES.permanent, pigs: 4000, soldPigs: 2800 });

    set(sim, { paid: 1.2 });
    let now = shown();
    expect(now).toEqual({ ...usual, wheat: now.wheat, pigs: 4800, soldPigs: Math.round(usual.soldPigs * 1.2) });
    expect(now.wheat).toBeCloseTo(usual.wheat * 1.2, 6);
    // It is paid for as it is shown.
    trade.unpaid = 10;
    expect(-costOf(sim, () => sim.run(1, 1))).toBeCloseTo((priceNow(world, trade) * 10) / 1000, 0);
    expect(costOf(sim, () => sim.send({ type: "buyAnimals", barn: pigsty.id, count: 10 }))).toBe(4800);

    set(sim, { paid: 1, buying: 1.5 });
    now = shown();
    expect(now).toMatchObject({ machine: usual.machine * 1.5, seed: usual.seed, water: usual.water, wages: usual.wages });
    const worth = assets(world).machines;
    expect(costOf(sim, () => sim.send({ type: "order", model, bay: null }))).toBe(now.machine);
    // A machine that is dear is worth as much to the bank.
    expect(assets(world).machines - worth).toBe(now.machine);
    sim.send({ type: "openPlan", open: true });
    expect(sim.send({ type: "build", drawn: { kind: "structure", structure: "shed", position: [400, 400], heading: 0 } })).toBeNull();
    expect(planCost(world)).toBe(STRUCTURE_PRICES.shed.cost * 1.5);
    // A plan that is open has its prices changed with it.
    set(sim, { buying: 2 });
    expect(planCost(world)).toBe(STRUCTURE_PRICES.shed.cost * 2);
    expect(panelData(world, "buildMenu").buying).toBe(2);
    sim.send({ type: "openPlan", open: false });

    set(sim, { buying: 1, running: 1.5 });
    now = shown();
    expect(now).toMatchObject({ machine: usual.machine, seed: usual.seed * 1.5, water: usual.water * 1.5, wages: usual.wages * 1.5, pigs: usual.pigs });
    expect(costOf(sim, () => sim.send({ type: "buySupply", store: silo.id, good: "wheat-seed", amount: 1000 }))).toBeCloseTo(now.seed, 6);

    set(sim, { running: 1, interest: 1.5 });
    now = shown();
    expect(now.overdraft).toBeCloseTo(usual.overdraft * 1.5, 2);
    expect(now.loan).toBeCloseTo(usual.loan * 1.5, 2);
    expect({ ...now, overdraft: 0, loan: 0, wheat: 0 }).toEqual({ ...usual, overdraft: 0, loan: 0, wheat: 0 });
    // Without interest a loan is paid back as it was lent.
    set(sim, { interest: 0 });
    const [free] = panelData(world, "loanOffers", { purchase: { what: "machine", model, bay: null }, every: 1 }).offers;
    expect([free!.rate, free!.interest]).toEqual([0, 0]);
    sim.dispose();
});

test("work for neighbours pays by the difficulty, and what is offered already stays as it was offered", async () => {
    const sim = await createSim({ month: 7, countryside: true });
    const { world } = sim;
    const contracts = world.resource(Contracts);
    const offered = (paid: number) => {
        contracts.list = [];
        set(sim, { paid });
        makeOffers(world, 3, 0);
        return contracts.list.filter(isFieldContract);
    };
    const usual = offered(1);
    const pays = usual.map((c) => c.pay);
    expect(pays.length).toBeGreaterThan(0);
    const less = offered(0.8);
    expect(less.map((c) => c.field)).toEqual(usual.map((c) => c.field));
    expect(less.map((c) => c.pay)).toEqual(pays.map((pay) => Math.round((pay * 0.8) / 10) * 10));
    expect(usual.map((c) => c.pay)).toEqual(pays);
    sim.dispose();
}, 60_000);

test("weather takes so much more or less off a crop", async () => {
    const lost = async (weather: number) => {
        const sim = await createSim({ month: 6, weather: true });
        const field = sim.field([[-60, -50], [60, -50], [60, 50], [-60, 50]]);
        plant(sim.world, field.id, "oats", { ...sowing("oats", today(sim.world) - 3.5, 1), spoils: 100 });
        set(sim, { weather });
        sim.send({ type: "forceWeather", on: true, forced: { kind: "storm", from: 0, days: 1000 } });
        sim.run(MONTH / 10);
        const { weather: by } = field.growth!;
        sim.dispose();
        return by ? by.dry + by.wet + by.frost + by.storm : 0;
    };
    const [none, some, much] = [await lost(0), await lost(0.5), await lost(1)];
    expect(none).toBe(0);
    expect(some).toBeGreaterThan(0);
    expect(much / some).toBeWithin(1.7, 2.01);
}, 60_000);

test("a loan that is signed keeps its terms", async () => {
    const sim = await createSim({ money: 1_000_000 });
    const { world } = sim;
    sim.farm({ buildings: ["parking-small"] });
    const purchase = { what: "machine", model: new UtilityTractor().model, bay: null } as const;
    const [offer] = panelData(world, "loanOffers", { purchase, every: 1 }).offers;
    expect(sim.send({ type: "borrow", purchase, every: 1, years: offer!.years, payment: offer!.payment })).toBeNull();
    set(sim, LEVELS["very-hard"]);
    expect(world.resource(Loans).list[0]).toMatchObject({ rate: offer!.rate, payment: offer!.payment });
    sim.dispose();
});

test("the bank gives notice when it starts to take things back, and withdraws it when it stops", async () => {
    const sim = await createSim();
    const { world } = sim;
    set(sim, { repossession: false });
    const loan = { id: 1, label: "a tractor", kind: "machine" as const, principal: 1000, rate: 0.05, every: 1 as const, payment: 90, left: 9, due: 1000, paid: 0, owed: 800, overdue: 400, misses: 4, missedAgain: 1000, takesAt: null };
    const late = { ...loan, id: 2, misses: 1 };
    world.resource(Loans).list.push(loan, late);
    set(sim, { repossession: true });
    expect(loan.takesAt).not.toBeNull();
    expect(late.takesAt).toBeNull();
    expect(world.resource(Loans).news).toContain("in a month");
    // Another change leaves the date alone.
    const at = loan.takesAt;
    set(sim, { repossession: true, paid: 0.9 });
    expect(loan.takesAt).toBe(at);
    set(sim, { repossession: false });
    expect(loan.takesAt).toBeNull();
    sim.dispose();
});

test("a first farm can still be bought at its hardest", async () => {
    const sim = await createSim({ money: LEVELS["very-hard"].money });
    const { world } = sim;
    set(sim, LEVELS["very-hard"]);
    const { buying } = world.resource(Difficulty);
    const machines = 45_000 + 120_000 + 20_000 + 15_000;
    const places = 3 * STRUCTURE_PRICES["parking-large"].cost + STRUCTURE_PRICES["seed-silo"].cost + STRUCTURE_PRICES.silo.cost;
    // The rest is for a few hectares of land and the first seed.
    expect(balance(world) + borrowable(world) - (machines + places) * buying).toBeGreaterThan(150_000);
    sim.dispose();
});
