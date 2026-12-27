import type { Plugin, World } from "@dylanebert/shallot";
import { Devices } from "@dylanebert/shallot/input";
import type { Every, LoanKind, Offer } from "./economy/credit";
import { borrowProblem, buyOnLoan } from "./economy/loans";

/** Something the player wants to buy on a loan. */
export interface LoanRequest {
    /** what it is, as in "Your loan for the shed" */
    label: string;
    kind: LoanKind;
    cost(): number;
    /** why it can't be bought whatever it costs, or null */
    problem(): string | null;
    /** pays for it, and marks it with the loan */
    buy(loan: number): boolean;
}

/** The window where a loan is chosen. */
export const LoanDesk = {
    create: () => ({
        request: null as LoanRequest | null,
        every: 1 as Every,
        version: 0,
    }),
};

export function askForLoan(world: World, request: LoanRequest | null): void {
    const desk = world.resource(LoanDesk);
    desk.request = request;
    desk.version++;
}

/** Why the loan asked for can't be had, or null. */
export function requestProblem(world: World): string | null {
    const { request } = world.resource(LoanDesk);
    return request && (request.problem() ?? borrowProblem(world, request.cost()));
}

/** Sign for one of the offers. Returns whether it was bought. */
export function takeOffer(world: World, offer: Offer): boolean {
    const { request } = world.resource(LoanDesk);
    // The price may have changed since the offer was made.
    if (!request || requestProblem(world) || offer.principal !== request.cost() || !buyOnLoan(world, offer, request.label, request.buy)) return false;
    askForLoan(world, null);
    return true;
}

export const LoanDeskPlugin: Plugin = {
    name: "LoanDesk",
    systems: [
        {
            name: "LoanDesk/Close",
            update(world) {
                if (world.resource(LoanDesk).request && world.resource(Devices).keys.pressed.has("Escape")) askForLoan(world, null);
            },
        },
    ],
};
