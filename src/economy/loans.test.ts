import { describe, expect, test } from "bun:test";
import { createApp, type World } from "@dylanebert/shallot";
import { buyPlot, Land, PLAYER, type Plot } from "../countryside/land";
import { createField, ownFields } from "../fields";
import type { Point2 } from "../fields/geometry";
import { Intake } from "../planning/intake";
import { addStructure, buyVehicle, deleteStructure, orderVehicle, type Housing, makeStructure, Parking, Structures } from "../structures";
import { DEFAULT_SETTINGS, type Heightmap, RESOLUTION, Terrain } from "../terrain";
import { UtilityTractor, Vehicles } from "../vehicles";
import { hire, workers, workersStep } from "../workers";
import { Clock, MONTH } from "./clock";
import { makeOffer, overdraftRate, SCORE, STARTING_SCORE } from "./credit";
import { Difficulty } from "./difficulty";
import { advanceLoans, borrowable, borrowProblem, buyOnLoan, creditLimit, type Loan, loanDebt, Loans, LoansPlugin, payOff, repay, worth } from "./loans";
import { canAfford, Money, spend } from "./money";
import { vehicleValue } from "./net-worth";
import { vehiclePrice } from "./prices";
import { SALE_SHARE } from "./repossession";

const square = (x: number, z: number, size = 100): Point2[] => [[x, z], [x + size, z], [x + size, z + size], [x, z + size]];
const plot = (id: number, x: number, price = 100_000): Plot => ({ id, points: square(x, 0), field: null, byRoad: true, owner: null, price, usable: 9_000 });

/** A bank, flat ground with two plots for sale, and a way to let months go by. */
async function withBank(run: (world: World, pass: (months: number) => void) => void) {
    const app = await createApp({ defaults: false, plugins: [] });
    try {
        const { world } = app;
        world.resource(Terrain).map = { settings: { ...DEFAULT_SETTINGS, size: 1024 }, heights: new Float32Array(RESOLUTION * RESOLUTION).fill(5), min: 5, max: 5 } as unknown as Heightmap;
        Object.assign(world.resource(Land), { enforced: true, plots: [plot(1, 0), plot(2, 100)] });
        LoansPlugin.initialize!(world);
        run(world, (months) => {
            for (let left = months; left > 1e-9; left -= 0.1) {
                const seconds = Math.min(left, 0.1) * MONTH;
                world.resource(Clock).elapsed += seconds;
                advanceLoans(world, seconds);
            }
        });
    } finally {
        app.dispose();
    }
}

/** A finished house, without the meshes to draw it. */
function addHouse(world: World, kind: "farmhouse" | "workers-cabin"): Housing {
    const house = Object.assign(makeStructure(kind), { id: 99 }) as Housing;
    world.resource(Structures).list.push(house);
    return house;
}

/** Buy nothing in particular on a loan. */
function borrow(world: World, amount = 60_000, every: 1 | 3 | 12 = 1): Loan {
    const { score, list } = world.resource(Loans);
    expect(buyOnLoan(world, makeOffer("machine", amount, 1, every, score), "a thing", () => spend(world, amount))).toBe(true);
    expect(list).toHaveLength(world.resource(Loans).list.length);
    return world.resource(Loans).list.at(-1)!;
}

test("a loan pays for the thing, and is left out when that can't be bought", () =>
    withBank((world) => {
        const money = world.resource(Money);
        borrow(world);
        expect(money.balance).toBe(500_000);
        expect(loanDebt(world)).toBe(60_000);
        expect(buyOnLoan(world, makeOffer("machine", 50_000, 1, 1, 650), "nothing", () => false)).toBe(false);
        expect([money.balance, world.resource(Loans).list.length]).toEqual([500_000, 1]);
    }));

test("how much can be borrowed goes by net worth, and debt counts against it", () =>
    withBank((world) => {
        const most = borrowable(world);
        expect(most).toBeGreaterThan(500_000);
        expect(borrowProblem(world, most)).toBeNull();
        expect(borrowProblem(world, most + 1)).toContain("at most");
        expect(borrowProblem(world, 4_999)).toContain("start at");
        // Land keeps its worth, whether it is paid or borrowed for.
        const buy = (loan: number) => buyPlot(world, 1, loan);
        expect(buyOnLoan(world, makeOffer("property", 100_000, 5, 1, 650), "plot 1", buy)).toBe(true);
        expect(worth(world)).toBe(500_000);
        expect(borrowable(world)).toBe(most - 100_000);
        expect(buyPlot(world, 2)).toBe(true);
        expect([worth(world), borrowable(world)]).toEqual([500_000, most - 100_000]);
        world.resource(Intake).sandbox = true;
        expect(borrowProblem(world, 10_000)).not.toBeNull();
    }));

test("installments paid on time wear the loan down and raise the score, until it is paid off", () =>
    withBank((world, pass) => {
        const { rate, payment } = borrow(world);
        const state = world.resource(Loans);
        const money = world.resource(Money);
        pass(1.05);
        expect(money.balance).toBeCloseTo(500_000 - payment, 6);
        expect(state.list[0]!.owed).toBeCloseTo(60_000 * (1 + rate / 12) - payment, 6);
        expect(state.score).toBe(STARTING_SCORE + SCORE.onTime);
        pass(11);
        expect(state.list).toHaveLength(0);
        expect(state.score).toBe(STARTING_SCORE + 12 * SCORE.onTime + SCORE.paidOff);
        expect(500_000 - money.balance).toBeCloseTo(makeOffer("machine", 60_000, 1, 1, STARTING_SCORE).interest + 60_000, 4);
    }));

test("money goes below zero as far as the credit line, and that costs interest and score", () =>
    withBank((world, pass) => {
        const money = world.resource(Money);
        const line = creditLimit(world);
        expect(canAfford(world, 500_000 + line)).toBe(true);
        expect(canAfford(world, 500_001 + line)).toBe(false);
        Object.assign(world.resource(Land).plots[0]!, { owner: PLAYER, price: 1_000_000 });
        money.balance = 0;
        expect(spend(world, 12_000)).toBe(true);
        pass(1.05);
        expect(money.balance).toBeCloseTo(-12_000 * (1 + overdraftRate(STARTING_SCORE) / 12), 0);
        expect(world.resource(Loans).score).toBe(STARTING_SCORE + SCORE.overdrawn);
    }));

test("below zero no installment is paid: the score drops, a fee is added, new loans cost more, and it is caught up with later", () =>
    withBank((world, pass) => {
        const state = world.resource(Loans);
        const money = world.resource(Money);
        world.resource(Difficulty).repossession = false;
        Object.assign(world.resource(Land).plots[0]!, { owner: PLAYER, price: 1_000_000 });
        // Once a year, so that what is missed again is the same one.
        const loan = borrow(world, 60_000, 12);
        const { rate, payment } = loan;
        pass(11.95);
        money.balance = -1000;
        pass(0.1);
        expect([loan.misses, loan.left]).toEqual([1, 0]);
        expect(loan.overdue).toBeCloseTo(60_000 * (1 + rate) + Math.round(payment * 0.05), 0);
        expect(money.balance).toBeGreaterThan(-1100);
        expect(state.score).toBeLessThanOrEqual(STARTING_SCORE + SCORE.missed);
        expect(state.news).toContain("overdue");
        expect(makeOffer("machine", 60_000, 1, 12, state.score).rate).toBeGreaterThan(rate);
        expect(loan.rate).toBe(rate);
        pass(2);
        expect(loan.misses).toBe(3);
        expect(borrowProblem(world, 10_000)).toContain("overdue");
        // Without repossession nothing is taken, however long it lasts.
        pass(5);
        expect(state.list).toEqual([loan]);
        expect(loan.takesAt).toBeNull();
        expect(world.resource(Land).plots[0]!.owner).toBe(PLAYER);
        const due = loan.overdue;
        money.balance = 200_000;
        pass(0.1);
        expect(state.list).toHaveLength(0);
        expect(money.balance).toBeCloseTo(200_000 - due, 0);
        expect(borrowProblem(world, 10_000)).toBeNull();
    }));

test("a loan is paid off at once from cash, and money paid back goes to its loan first", () =>
    withBank((world) => {
        const state = world.resource(Loans);
        const money = world.resource(Money);
        const loan = borrow(world);
        const { payment } = loan;
        expect(repay(world, loan.id, 20_000)).toBe(0);
        expect([loan.owed, loan.payment < payment]).toEqual([40_000, true]);
        money.balance = 39_999;
        expect(payOff(world, loan.id)).toBe(false);
        money.balance = 40_000;
        expect(payOff(world, loan.id)).toBe(true);
        expect([money.balance, state.list.length, state.score]).toEqual([0, 0, STARTING_SCORE]);
        expect(repay(world, loan.id, 500)).toBe(500);

        // An order called off doesn't turn a loan into cash.
        money.balance = 100_000;
        const parking = addStructure(world, "parking-large", [50, 50], 0) as Parking;
        const { cost } = vehiclePrice(new UtilityTractor());
        const order = (id: number) => orderVehicle(world, UtilityTractor, null, id) !== null;
        expect(buyOnLoan(world, makeOffer("machine", cost, 3, 1, 650), "a tractor", order)).toBe(true);
        expect(parking.orders[0]!.loan).toBe(state.list[0]!.id);
        deleteStructure(world, parking.id);
        expect([money.balance, state.list.length]).toEqual([100_000, 0]);
    }));

describe("repossession", () => {
    /** Go broke, and wait until the notice is almost up. */
    const goBroke = (world: World, pass: (months: number) => void) => {
        world.resource(Money).balance = -100;
        pass(3.05);
        expect(world.resource(Loans).list[0]!.takesAt).not.toBeNull();
        pass(0.9);
    };

    test("a machine is taken a month after the third miss, but not while it is out", () =>
        withBank((world, pass) => {
            const state = world.resource(Loans);
            const parking = addStructure(world, "parking-large", [50, 50], 0) as Parking;
            const tractor = buyVehicle(world, parking, UtilityTractor)!;
            const loan = borrow(world, 45_000);
            tractor.loan = loan.id;
            goBroke(world, pass);
            tractor.task = "Ploughing";
            pass(0.3);
            expect(world.resource(Vehicles).list).toEqual([tractor]);
            tractor.task = null;
            const owed = loan.owed + loan.overdue;
            const value = vehicleValue(world, tractor, world.resource(Clock).elapsed / MONTH + 1);
            pass(0.01);
            expect(world.resource(Vehicles).list).toHaveLength(0);
            expect(parking.bays[0]).toBeNull();
            expect(state.news).toContain("took back the");
            expect(loan.overdue).toBe(0);
            expect(loan.owed).toBeCloseTo(owed - value * SALE_SHARE, -1);
            expect(loan.payment).toBeGreaterThan(0);
            expect(loan.misses).toBe(0);
            // Nothing is left to take for what is still owed.
            pass(6);
            expect(state.list).toEqual([loan]);
            expect(world.resource(Structures).list).toHaveLength(1);
        }));

    test("land goes with what stands on it, for sale again, and what is over is the player's", () =>
        withBank((world, pass) => {
            const plots = world.resource(Land).plots;
            for (const p of plots) p.owner = PLAYER;
            const parking = addStructure(world, "parking-large", [50, 50], 0) as Parking;
            const other = addStructure(world, "parking-small", [150, 50], 0);
            buyVehicle(world, parking, UtilityTractor);
            createField(world, [[10, 70], [40, 70], [40, 95], [10, 95]]);
            createField(world, [[110, 70], [140, 70], [140, 95], [110, 95]]);
            const loan = borrow(world, 60_000);
            plots[0]!.loan = loan.id;
            goBroke(world, pass);
            pass(0.2);
            expect(plots.map((p) => p.owner)).toEqual([null, PLAYER]);
            expect(world.resource(Structures).list).toEqual([other]);
            expect(world.resource(Vehicles).list).toHaveLength(0);
            expect(ownFields(world)).toHaveLength(1);
            // The land and the tractor fetch more than was owed.
            expect(world.resource(Loans).list).toHaveLength(0);
            expect(world.resource(Money).balance).toBeGreaterThan(20_000);
        }));

    test("with the rule off nothing is ever taken", () =>
        withBank((world, pass) => {
            world.resource(Difficulty).repossession = false;
            const [land] = world.resource(Land).plots;
            land!.owner = PLAYER;
            land!.loan = borrow(world).id;
            world.resource(Money).balance = -100;
            pass(8);
            expect(land!.owner).toBe(PLAYER);
        }));

    test("workers who live in a house get notice before it is taken", () =>
        withBank((world, pass) => {
            const cabin = addHouse(world, "workers-cabin");
            hire(world, cabin, "seasonal");
            cabin.wanted!.harvesting = 2;
            cabin.loan = borrow(world).id;
            goBroke(world, pass);
            expect(workers(world)).toHaveLength(1);
            pass(0.2);
            // Still there, but on the way out, and nobody is hired after them.
            expect(world.resource(Structures).list).toContain(cabin);
            expect(workers(world)[0]!.leaving).toBe(true);
            expect(cabin.wanted!.harvesting).toBe(0);
            // Unpaid wages hold them for a month at most.
            workersStep(world);
            pass(1.1);
            workersStep(world);
            expect(workers(world)).toHaveLength(0);
            pass(0.1);
            expect(world.resource(Structures).list).not.toContain(cabin);
        }));
});

test("wages may be paid from the credit line, but not beyond it", () =>
    withBank((world, pass) => {
        const house = addHouse(world, "farmhouse");
        world.resource(Land).plots[0]!.owner = PLAYER;
        const worker = hire(world, house, "permanent")!;
        const money = world.resource(Money);
        money.balance = 100;
        pass(1);
        workersStep(world);
        expect(money.balance).toBeLessThan(0);
        expect(worker.unpaidSince).toBeNull();
        money.balance = -creditLimit(world) - 1;
        pass(1);
        workersStep(world);
        expect(worker.unpaidSince).not.toBeNull();
    }));
