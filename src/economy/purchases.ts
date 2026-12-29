import type { World } from "@dylanebert/shallot";
import { Auctions, settleAuction } from "../countryside/auction";
import { buyPlot, plotOf, saleProblem } from "../countryside/land";
import { confirmPlan, planCost, planJobs, Planning, planProblem } from "../planning";
import { modelNamed, orderVehicle, Parking, spaceProblem } from "../structures";
import { buildingOf } from "../sim/building";
import { type Every, type LoanKind, offers } from "./credit";
import { buyingPrice, Difficulty } from "./difficulty";
import { borrowable, borrowProblem, buyOnLoan, Loans } from "./loans";
import { vehiclePrice } from "./prices";

/** Something the player can buy on a loan: a machine for a bay, or for any that suits; a plot; the plot won at the auction; or all that is planned. */
export type Purchase = { what: "machine"; model: string; bay: Bay | null } | { what: "plot"; plot: number } | { what: "auction" } | { what: "plan" };

/** A bay, by the id of what it is in. */
export interface Bay {
    parking: number;
    bay: number;
}

/** What a purchase comes to. */
interface Terms {
    /** what it is, as in "Your loan for the shed" */
    label: string;
    kind: LoanKind;
    cost: number;
    /** why it can't be bought whatever it costs, or null */
    problem: string | null;
    /** pays for it, and marks it with the loan */
    buy(loan: number): boolean;
}

const GONE = "That space is gone";

function terms(world: World, purchase: Purchase): Terms {
    switch (purchase.what) {
        case "machine": {
            const Model = modelNamed(purchase.model);
            const { bay } = purchase;
            const parking = bay && buildingOf(world, bay.parking, Parking);
            const ref = bay && parking ? { parking, bay: bay.bay } : null;
            return {
                label: `a ${purchase.model.toLowerCase()}`,
                kind: "machine",
                cost: buyingPrice(world, vehiclePrice(new Model())).cost,
                problem: bay && !ref ? GONE : spaceProblem(world, Model, ref),
                buy: (loan) => orderVehicle(world, Model, ref, loan) !== null,
            };
        }
        case "plot":
            return { label: `plot ${purchase.plot}`, kind: "property", cost: plotOf(world, purchase.plot)?.price ?? 0, problem: saleProblem(world, purchase.plot), buy: (loan) => buyPlot(world, purchase.plot, loan) };
        case "auction": {
            const { owed } = world.resource(Auctions);
            return { label: owed ? `plot ${owed.plot}` : "a plot", kind: "property", cost: owed?.amount ?? 0, problem: owed ? null : "It is paid for", buy: (loan) => settleAuction(world, loan) };
        }
        case "plan": {
            const jobs = planJobs(world);
            return {
                label: jobs.length === 1 ? `the ${jobs[0]!.label.toLowerCase()}` : `a plan of ${jobs.length} jobs`,
                kind: "property",
                cost: planCost(world),
                problem: world.resource(Planning).active ? planProblem(world) : "The plan is closed",
                buy: (loan) => confirmPlan(world, loan),
            };
        }
    }
}

/** What the loan window shows: the loans there are for a purchase, paid off so many months apart. */
export function loanOffers(world: World, { purchase, every }: { purchase: Purchase; every: Every }) {
    const { label, kind, cost, problem } = terms(world, purchase);
    const { score } = world.resource(Loans);
    return { label, cost, score, problem: problem ?? borrowProblem(world, cost), borrowable: borrowable(world), offers: offers(kind, cost, every, score, world.resource(Difficulty).interest) };
}

/** Buy something on the loan of so many years. `payment` is the installment the player saw. Returns why it can't be, or null. */
export function borrow(world: World, { purchase, every, years, payment }: { purchase: Purchase; every: Every; years: number; payment: number }): string | null {
    const { problem, offers } = loanOffers(world, { purchase, every });
    if (problem) return problem;
    const offer = offers.find((o) => o.years === years);
    // The price, or what the bank thinks of the player, may have changed since.
    if (offer?.payment !== payment) return "The bank's terms have changed";
    const { label, buy } = terms(world, purchase);
    return buyOnLoan(world, offer, label, buy) ? null : "It can't be bought now";
}
